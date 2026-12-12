-- A manual meeting opts into this lifecycle through the AdminWeb Meetings
-- workflow. Session types alone cannot identify manual Trial/Subsidy bookings.
CREATE TYPE public.manual_meeting_format AS ENUM ('in_person', 'online');
CREATE TYPE public.manual_meeting_confirmation AS ENUM ('admin', 'guest_link');
CREATE TABLE public.manual_meetings (
  session_id uuid PRIMARY KEY REFERENCES public.sessions(id) ON DELETE CASCADE,
  format public.manual_meeting_format NOT NULL DEFAULT 'in_person',
  selected_linked_parents uuid[] NOT NULL DEFAULT '{}',
  confirmation public.manual_meeting_confirmation,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  completed_at timestamptz,
  CHECK ((confirmation IS NULL) = (confirmed_at IS NULL))
);

CREATE TABLE public.manual_meeting_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.manual_meetings(session_id) ON DELETE CASCADE,
  recipient_kind text NOT NULL CHECK (recipient_kind IN ('student', 'parent', 'staff')),
  recipient_id uuid NOT NULL,
  token text NOT NULL UNIQUE DEFAULT ('m_' || translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_')),
  revoked_at timestamptz,
  selected boolean NOT NULL DEFAULT true,
  delivery_status text NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'sending', 'sent', 'failed', 'missing_contact')),
  delivery_revision uuid NOT NULL DEFAULT gen_random_uuid(),
  delivery_lease_until timestamptz,
  sms_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  update_notice boolean NOT NULL DEFAULT false
);
CREATE INDEX manual_meeting_invitation_session ON public.manual_meeting_invitations(session_id);
CREATE UNIQUE INDEX manual_meeting_invitation_active_recipient
  ON public.manual_meeting_invitations(session_id, recipient_kind, recipient_id) WHERE revoked_at IS NULL;

-- Keep the dispatch guard even if the invitation or meeting is later deleted.
ALTER TABLE public.messages ADD COLUMN manual_meeting_invitation_id uuid;

CREATE TABLE public.manual_meeting_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.manual_meetings(session_id) ON DELETE CASCADE,
  invitation_id uuid NOT NULL REFERENCES public.manual_meeting_invitations(id) ON DELETE CASCADE,
  proof uuid NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  admitted_at timestamptz,
  UNIQUE (invitation_id, proof)
);
CREATE INDEX manual_meeting_visit_session ON public.manual_meeting_visits(session_id);

-- Retired rows are durable deletion work. Retain them even if the Session is
-- deleted, so old provider credentials cannot survive deleting the booking.
CREATE TABLE public.manual_meeting_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  retired_at timestamptz,
  retry_retirement_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX manual_meeting_current_room
  ON public.manual_meeting_rooms(session_id) WHERE retired_at IS NULL;
CREATE INDEX manual_meeting_retired_rooms
  ON public.manual_meeting_rooms(retry_retirement_at, retired_at) WHERE retired_at IS NOT NULL;

CREATE TABLE public.manual_meeting_hosts (
  room_id uuid NOT NULL REFERENCES public.manual_meeting_rooms(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, staff_id)
);

ALTER TABLE public.manual_meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_meeting_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_meeting_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_meeting_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_meeting_hosts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.manual_meetings, public.manual_meeting_invitations, public.manual_meeting_visits,
  public.manual_meeting_rooms, public.manual_meeting_hosts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.manual_meetings TO authenticated;
GRANT ALL ON public.manual_meetings, public.manual_meeting_invitations, public.manual_meeting_visits,
  public.manual_meeting_rooms, public.manual_meeting_hosts TO service_role;
CREATE POLICY admin_manual_meeting_access ON public.manual_meetings TO authenticated
  USING ((SELECT public.is_adminstaff_active())) WITH CHECK ((SELECT public.is_adminstaff_active()));

-- Rescheduling and roster triggers serialize on the Session without conflicting
-- with foreign key/retention key-share locks held by roster and log writes.
DO $$
DECLARE v_definition text := pg_get_functiondef(
  'public.create_admin_meeting(public.session_type,timestamptz,timestamptz,uuid[],uuid[],uuid[],uuid,uuid,uuid[])'::regprocedure
);
BEGIN
  IF strpos(v_definition, 'FOR UPDATE;') = 0 THEN
    RAISE EXCEPTION 'Expected existing manual meeting Session lock';
  END IF;
  EXECUTE replace(v_definition, 'FOR UPDATE;', 'FOR NO KEY UPDATE;');
END;
$$;

CREATE FUNCTION private.retire_manual_meeting_room(p_session_id uuid) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  UPDATE public.manual_meeting_rooms SET retired_at = now(), retry_retirement_at = now()
  WHERE session_id = p_session_id AND retired_at IS NULL;
  DELETE FROM public.manual_meeting_visits WHERE session_id = p_session_id;
$$;

CREATE FUNCTION public.manual_meeting_recipients(p_session_id uuid)
RETURNS TABLE (kind text, id uuid, automatic boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT r.kind, r.id, bool_or(r.automatic) FROM (
  SELECT 'student' AS kind, ss.student_id AS id, true AS automatic FROM public.sessions_students ss
    JOIN public.students s ON s.id = ss.student_id AND s.deleted_at IS NULL
    WHERE ss.session_id = p_session_id AND NOT ss.planned_absence
  UNION ALL
  SELECT 'parent', sp.parent_id, true FROM public.sessions_parents sp
    JOIN public.parents p ON p.id = sp.parent_id AND p.deleted_at IS NULL
    WHERE sp.session_id = p_session_id
  UNION ALL
  SELECT 'parent', p.id, p.id = ANY(m.selected_linked_parents) FROM public.manual_meetings m
    JOIN public.sessions session ON session.id = m.session_id AND session.type IN ('TRIAL_SESSION', 'SUBSIDY_INTERVIEW')
    JOIN public.sessions_students ss ON ss.session_id = m.session_id AND NOT ss.planned_absence
    JOIN public.students s ON s.id = ss.student_id AND s.deleted_at IS NULL
    JOIN public.parents_students ps ON ps.student_id = s.id
    JOIN public.parents p ON p.id = ps.parent_id AND p.deleted_at IS NULL
    WHERE m.session_id = p_session_id AND (m.format = 'in_person' OR p.id = ANY(m.selected_linked_parents))
  UNION ALL
  SELECT 'staff', ss.staff_id, true FROM public.sessions_staff ss
    JOIN public.staff s ON s.id = ss.staff_id AND s.deleted_at IS NULL
    WHERE ss.session_id = p_session_id AND NOT ss.planned_absence
  ) r GROUP BY r.kind, r.id;
$$;

CREATE FUNCTION private.sync_manual_meeting_invitations(p_session_id uuid, p_updated boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_revoked integer;
  v_active boolean;
BEGIN
  SELECT s.status = 'ACTIVE' AND m.completed_at IS NULL INTO v_active
  FROM public.sessions s JOIN public.manual_meetings m ON m.session_id = s.id
  WHERE s.id = p_session_id AND s.calendar_tombstone_until IS NULL AND s.deleted_at IS NULL;
  UPDATE public.manual_meetings m SET selected_linked_parents = ARRAY(
    SELECT p.id FROM unnest(m.selected_linked_parents) p(id)
    WHERE EXISTS (SELECT 1 FROM public.manual_meeting_recipients(p_session_id) r WHERE r.kind = 'parent' AND r.id = p.id)
  ) WHERE m.session_id = p_session_id AND cardinality(m.selected_linked_parents) > 0;
  UPDATE public.manual_meeting_invitations i SET revoked_at = now()
  WHERE i.session_id = p_session_id AND i.revoked_at IS NULL
    AND (v_active IS NOT TRUE OR NOT EXISTS (
      SELECT 1 FROM public.manual_meeting_recipients(p_session_id) r
      WHERE (r.kind, r.id) = (i.recipient_kind, i.recipient_id) AND (NOT i.selected OR r.automatic)
    ));
  GET DIAGNOSTICS v_revoked = ROW_COUNT;
  IF v_revoked > 0 OR v_active IS NOT TRUE OR p_updated THEN
    PERFORM private.retire_manual_meeting_room(p_session_id);
  END IF;
  IF v_active IS NOT TRUE THEN RETURN; END IF;
  IF p_updated THEN
    UPDATE public.manual_meeting_invitations SET delivery_status = 'pending', delivery_revision = gen_random_uuid(),
      delivery_lease_until = NULL, update_notice = true
    WHERE session_id = p_session_id AND revoked_at IS NULL;
  END IF;
  INSERT INTO public.manual_meeting_invitations AS i(session_id, recipient_kind, recipient_id, update_notice, selected)
  SELECT p_session_id, r.kind, r.id, p_updated, r.automatic FROM public.manual_meeting_recipients(p_session_id) r
  ON CONFLICT (session_id, recipient_kind, recipient_id) WHERE revoked_at IS NULL
  DO UPDATE SET selected = EXCLUDED.selected WHERE i.selected IS DISTINCT FROM EXCLUDED.selected;
END;
$$;

CREATE FUNCTION private.on_manual_meeting_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_updated boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_updated := OLD.format <> NEW.format;
  END IF;
  PERFORM private.sync_manual_meeting_invitations(NEW.session_id, v_updated);
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_manual_meeting_invitations
AFTER INSERT OR UPDATE OF format, completed_at ON public.manual_meetings
FOR EACH ROW EXECUTE FUNCTION private.on_manual_meeting_change();

CREATE FUNCTION private.on_manual_meeting_session_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_updated boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.manual_meetings WHERE session_id = OLD.id) THEN
      PERFORM private.retire_manual_meeting_room(OLD.id);
    END IF;
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.manual_meetings WHERE session_id = NEW.id) THEN RETURN NEW; END IF;
  v_updated := (OLD.start_at, OLD.end_at) IS DISTINCT FROM (NEW.start_at, NEW.end_at);
  IF v_updated THEN
    UPDATE public.manual_meetings SET confirmation = NULL, confirmed_at = NULL
    WHERE session_id = NEW.id AND completed_at IS NULL;
  END IF;
  PERFORM private.sync_manual_meeting_invitations(NEW.id, v_updated);
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_manual_meeting_session
AFTER UPDATE OF start_at, end_at, status, calendar_tombstone_until, deleted_at ON public.sessions
FOR EACH ROW WHEN ((OLD.start_at, OLD.end_at, OLD.status, OLD.calendar_tombstone_until, OLD.deleted_at)
  IS DISTINCT FROM (NEW.start_at, NEW.end_at, NEW.status, NEW.calendar_tombstone_until, NEW.deleted_at))
EXECUTE FUNCTION private.on_manual_meeting_session_change();
CREATE TRIGGER retire_manual_meeting_on_delete
BEFORE DELETE ON public.sessions FOR EACH ROW EXECUTE FUNCTION private.on_manual_meeting_session_change();

CREATE FUNCTION private.revoke_retired_manual_meeting_recipient() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_session_id uuid;
BEGIN
  FOR v_session_id IN
    UPDATE public.manual_meeting_invitations SET revoked_at = now()
    WHERE recipient_kind = TG_ARGV[0] AND recipient_id = NEW.id AND revoked_at IS NULL
    RETURNING session_id
  LOOP
    PERFORM private.retire_manual_meeting_room(v_session_id);
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER revoke_retired_meeting_student AFTER UPDATE OF deleted_at ON public.students
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION private.revoke_retired_manual_meeting_recipient('student');
CREATE TRIGGER revoke_retired_meeting_parent AFTER UPDATE OF deleted_at ON public.parents
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION private.revoke_retired_manual_meeting_recipient('parent');
CREATE TRIGGER revoke_retired_meeting_staff AFTER UPDATE OF deleted_at ON public.staff
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION private.revoke_retired_manual_meeting_recipient('staff');

CREATE FUNCTION private.finish_manual_meeting_from_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_status public.sessions.status%TYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.manual_meetings WHERE session_id = NEW.session_id) THEN RETURN NEW; END IF;
  SELECT status INTO v_status FROM public.sessions WHERE id = NEW.session_id
    AND deleted_at IS NULL AND calendar_tombstone_until IS NULL FOR NO KEY UPDATE;
  IF v_status IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'Cannot log an inactive or cancelled session'; END IF;
  UPDATE public.manual_meetings SET completed_at = now() WHERE session_id = NEW.session_id AND completed_at IS NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finish_manual_meeting_from_log AFTER INSERT ON public.tutor_logs
FOR EACH ROW EXECUTE FUNCTION private.finish_manual_meeting_from_log();

CREATE FUNCTION public.save_manual_meeting(
  p_type public.session_type, p_start_at timestamptz, p_end_at timestamptz, p_format public.manual_meeting_format,
  p_student_ids uuid[], p_parent_ids uuid[], p_staff_ids uuid[], p_receiver_staff_ids uuid[],
  p_subject_id uuid DEFAULT NULL, p_original_session_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_format public.manual_meeting_format;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Active AdminStaff access required';
  END IF;
  IF p_original_session_id IS NOT NULL THEN
    SELECT m.format INTO v_format FROM public.sessions s
    JOIN public.manual_meetings m ON m.session_id = s.id
    WHERE s.id = p_original_session_id AND s.status = 'ACTIVE' AND s.calendar_tombstone_until IS NULL
      AND s.deleted_at IS NULL AND m.completed_at IS NULL FOR NO KEY UPDATE OF s;
    IF NOT FOUND THEN RAISE EXCEPTION 'Meeting is unavailable for editing'; END IF;
  END IF;
  v_id := public.create_admin_meeting(p_type, p_start_at, p_end_at, p_student_ids, p_parent_ids,
    p_staff_ids, p_subject_id, p_original_session_id, p_receiver_staff_ids);
  IF p_original_session_id IS NULL THEN
    INSERT INTO public.manual_meetings (session_id, format) VALUES (v_id, p_format);
  ELSE
    -- Refresh invitations after reconciling all assignments. Roster-only writes
    -- through other commands reconcile after commit, avoiding child → parent locks.
    UPDATE public.manual_meetings SET format = p_format,
      confirmation = CASE WHEN v_format = p_format THEN confirmation END,
      confirmed_at = CASE WHEN v_format = p_format THEN confirmed_at END WHERE session_id = v_id;
  END IF;
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.change_manual_meeting(p_session_id uuid, p_action text) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_meeting public.manual_meetings%ROWTYPE;
  v_status public.sessions.status%TYPE;
BEGIN
  IF NOT (SELECT public.is_adminstaff_active()) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Active AdminStaff access required';
  END IF;
  SELECT status INTO v_status FROM public.sessions WHERE id = p_session_id
    AND calendar_tombstone_until IS NULL AND deleted_at IS NULL FOR NO KEY UPDATE;
  SELECT * INTO v_meeting FROM public.manual_meetings WHERE session_id = p_session_id;
  IF NOT FOUND OR v_status IS NULL THEN RETURN NULL; END IF;
  IF v_meeting.completed_at IS NOT NULL THEN RETURN 'complete'; END IF;
  IF p_action = 'sync' AND v_status = 'ACTIVE' THEN
    UPDATE public.manual_meetings SET format = format WHERE session_id = p_session_id;
    RETURN CASE WHEN v_meeting.confirmed_at IS NULL THEN 'booked' ELSE 'confirmed' END;
  ELSIF p_action = 'confirm' AND v_status = 'ACTIVE' THEN
    UPDATE public.manual_meetings SET confirmed_at = now(), confirmation = 'admin'
    WHERE session_id = p_session_id AND confirmed_at IS NULL;
    RETURN 'confirmed';
  ELSIF p_action = 'cancel' AND v_status = 'ACTIVE' THEN
    UPDATE public.manual_meetings SET cancelled_at = now() WHERE session_id = p_session_id;
    UPDATE public.sessions SET status = 'INACTIVE' WHERE id = p_session_id;
    RETURN 'cancelled';
  ELSIF p_action = 'restore' AND v_status = 'INACTIVE' AND v_meeting.cancelled_at IS NOT NULL THEN
    UPDATE public.manual_meetings SET cancelled_at = NULL WHERE session_id = p_session_id;
    UPDATE public.sessions SET status = 'ACTIVE' WHERE id = p_session_id;
    RETURN CASE WHEN v_meeting.confirmed_at IS NULL THEN 'booked' ELSE 'confirmed' END;
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.manual_meeting_guest(p_token text, p_action text DEFAULT 'view', p_visit_proof uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_invitation public.manual_meeting_invitations%ROWTYPE;
  v_session public.sessions%ROWTYPE;
  v_meeting public.manual_meetings%ROWTYPE;
  v_visit public.manual_meeting_visits%ROWTYPE;
  v_room public.manual_meeting_rooms%ROWTYPE;
  v_result jsonb;
BEGIN
  SELECT * INTO v_invitation FROM public.manual_meeting_invitations WHERE token = p_token AND revoked_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_session FROM public.sessions WHERE id = v_invitation.session_id FOR NO KEY UPDATE;
  SELECT * INTO v_meeting FROM public.manual_meetings WHERE session_id = v_session.id;
  IF NOT FOUND OR v_session.status <> 'ACTIVE' OR v_session.calendar_tombstone_until IS NOT NULL OR v_session.deleted_at IS NOT NULL
    OR v_meeting.completed_at IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM public.manual_meeting_invitations i
      JOIN public.manual_meeting_recipients(v_session.id) r ON (r.kind, r.id) = (i.recipient_kind, i.recipient_id)
      WHERE i.id = v_invitation.id AND i.revoked_at IS NULL AND i.selected AND r.automatic
    ) THEN RETURN NULL;
  END IF;

  IF p_action = 'confirm' AND v_meeting.confirmed_at IS NULL THEN
    UPDATE public.manual_meetings SET confirmed_at = now(), confirmation = 'guest_link'
    WHERE session_id = v_session.id RETURNING * INTO v_meeting;
  END IF;
  v_result := jsonb_build_object('status', CASE WHEN v_meeting.confirmed_at IS NULL THEN 'booked' ELSE 'confirmed' END,
    'format', v_meeting.format, 'type', v_session.type, 'startAt', v_session.start_at, 'endAt', v_session.end_at);
  IF v_meeting.format = 'in_person' THEN RETURN v_result; END IF;

  SELECT * INTO v_room FROM public.manual_meeting_rooms WHERE session_id = v_session.id
    AND retired_at IS NULL AND url IS NOT NULL AND expires_at > now();
  v_result := v_result || jsonb_build_object('hostPresent', EXISTS (
    SELECT 1 FROM public.manual_meeting_hosts h JOIN public.staff s ON s.id = h.staff_id
    WHERE h.room_id = v_room.id AND h.last_seen_at > now() - interval '20 seconds'
      AND s.status = 'ACTIVE' AND s.role = 'ADMINSTAFF'
  ));
  IF p_visit_proof IS NULL THEN RETURN v_result; END IF;
  IF p_action = 'leave' THEN
    DELETE FROM public.manual_meeting_visits WHERE invitation_id = v_invitation.id AND proof = p_visit_proof;
    RETURN v_result;
  END IF;
  IF p_action = 'wait' THEN
    DELETE FROM public.manual_meeting_visits WHERE invitation_id = v_invitation.id AND last_seen_at < now() - interval '90 seconds';
    IF (SELECT count(*) FROM public.manual_meeting_visits WHERE invitation_id = v_invitation.id) >= 24
      AND NOT EXISTS (SELECT 1 FROM public.manual_meeting_visits WHERE invitation_id = v_invitation.id AND proof = p_visit_proof)
    THEN RETURN v_result || jsonb_build_object('admission', 'busy'); END IF;
    INSERT INTO public.manual_meeting_visits (session_id, invitation_id, proof)
    VALUES (v_session.id, v_invitation.id, p_visit_proof)
    ON CONFLICT (invitation_id, proof) DO UPDATE SET last_seen_at = now() RETURNING * INTO v_visit;
  ELSE
    UPDATE public.manual_meeting_visits SET last_seen_at = now()
    WHERE invitation_id = v_invitation.id AND proof = p_visit_proof AND last_seen_at > now() - interval '90 seconds'
    RETURNING * INTO v_visit;
  END IF;
  IF v_visit.id IS NULL THEN RETURN v_result; END IF;
  IF v_visit.admitted_at IS NULL OR v_room.id IS NULL THEN
    RETURN v_result || jsonb_build_object('admission', 'waiting', 'visitCode', left(v_visit.id::text, 8));
  END IF;
  v_result := v_result || jsonb_build_object('admission', 'admitted', 'visitCode', left(v_visit.id::text, 8), 'admittedRoom', v_room.id);
  IF p_action = 'join' THEN
    v_result := v_result || jsonb_build_object('room', jsonb_build_object(
      'id', v_room.id, 'url', v_room.url, 'expiresAt', v_room.expires_at, 'visitId', v_visit.id
    ));
  END IF;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.save_manual_meeting(public.session_type, timestamptz, timestamptz,
  public.manual_meeting_format, uuid[], uuid[], uuid[], uuid[], uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.change_manual_meeting(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.manual_meeting_guest(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_manual_meeting(public.session_type, timestamptz, timestamptz,
  public.manual_meeting_format, uuid[], uuid[], uuid[], uuid[], uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.change_manual_meeting(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manual_meeting_guest(text, text, uuid) TO service_role;

CREATE FUNCTION public.manual_meeting_host(
  p_session_id uuid, p_staff_id uuid, p_action text,
  p_room_id uuid DEFAULT NULL, p_room_url text DEFAULT NULL, p_visit_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_room public.manual_meeting_rooms%ROWTYPE;
  v_reserved boolean := false;
  v_present boolean;
  v_duration interval;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff WHERE id = p_staff_id AND status = 'ACTIVE' AND role = 'ADMINSTAFF') THEN
    RETURN NULL;
  END IF;
  SELECT s.end_at - s.start_at INTO v_duration FROM public.sessions s JOIN public.manual_meetings m ON m.session_id = s.id
  WHERE s.id = p_session_id AND s.status = 'ACTIVE' AND s.calendar_tombstone_until IS NULL
    AND s.deleted_at IS NULL AND m.format = 'online' AND m.completed_at IS NULL FOR NO KEY UPDATE OF s;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_room FROM public.manual_meeting_rooms WHERE session_id = p_session_id AND retired_at IS NULL;

  IF p_action = 'start' THEN
    IF v_room.expires_at <= now() OR (v_room.url IS NULL AND v_room.created_at < now() - interval '30 seconds') THEN
      UPDATE public.manual_meeting_rooms SET retired_at = now(), retry_retirement_at = now() WHERE id = v_room.id;
      UPDATE public.manual_meeting_visits SET admitted_at = NULL WHERE session_id = p_session_id;
      v_room := NULL;
    END IF;
    IF v_room.id IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.manual_meeting_rooms WHERE session_id = p_session_id AND retired_at IS NOT NULL AND expires_at > now()) THEN
        RETURN jsonb_build_object('retiring', true);
      END IF;
      INSERT INTO public.manual_meeting_rooms (session_id, expires_at) VALUES (
        p_session_id, now() + least(interval '4 hours', greatest(interval '30 minutes', v_duration + interval '20 minutes'))
      )
      RETURNING * INTO v_room;
      v_reserved := true;
    END IF;
  ELSIF p_action = 'publish' THEN
    IF v_room.id IS DISTINCT FROM p_room_id OR p_room_id IS NULL OR v_room.url IS NOT NULL
      OR v_room.created_at < now() - interval '30 seconds' OR p_room_url IS NULL THEN RETURN NULL; END IF;
    UPDATE public.manual_meeting_rooms SET url = p_room_url WHERE id = v_room.id RETURNING * INTO v_room;
  END IF;

  IF v_room.expires_at <= now() THEN v_room := NULL; END IF;
  IF p_action = 'heartbeat' AND v_room.id = p_room_id AND v_room.url IS NOT NULL THEN
    INSERT INTO public.manual_meeting_hosts (room_id, staff_id) VALUES (v_room.id, p_staff_id)
    ON CONFLICT (room_id, staff_id) DO UPDATE SET last_seen_at = now();
  ELSIF p_action = 'leave' THEN
    DELETE FROM public.manual_meeting_hosts WHERE room_id = p_room_id AND staff_id = p_staff_id;
  END IF;
  v_present := EXISTS (SELECT 1 FROM public.manual_meeting_hosts h WHERE h.room_id = v_room.id
    AND h.staff_id = p_staff_id AND h.last_seen_at > now() - interval '20 seconds');

  IF p_action = 'admit' THEN
    IF NOT v_present OR v_room.id IS DISTINCT FROM p_room_id THEN RETURN NULL; END IF;
    UPDATE public.manual_meeting_visits SET admitted_at = COALESCE(admitted_at, now())
    WHERE id = p_visit_id AND session_id = p_session_id AND last_seen_at > now() - interval '90 seconds'
      AND EXISTS (
        SELECT 1 FROM public.manual_meeting_invitations i
        JOIN public.manual_meeting_recipients(p_session_id) r ON (r.kind, r.id) = (i.recipient_kind, i.recipient_id)
        WHERE i.id = invitation_id AND i.revoked_at IS NULL AND i.selected AND r.automatic
      );
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  RETURN jsonb_build_object('present', v_present, 'room', CASE WHEN v_room.id IS NOT NULL THEN
    jsonb_build_object('id', v_room.id, 'url', v_room.url, 'expiresAt', v_room.expires_at, 'reserved', v_reserved) END,
    'visits', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'admitted', admitted_at IS NOT NULL) ORDER BY last_seen_at, id)
      FROM public.manual_meeting_visits WHERE session_id = p_session_id AND last_seen_at > now() - interval '90 seconds'), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.claim_manual_meeting_invitations(p_session_id uuid, p_retry_id uuid DEFAULT NULL)
RETURNS SETOF public.manual_meeting_invitations LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH targets AS (
    SELECT i.id FROM public.manual_meeting_invitations i
    JOIN public.manual_meeting_recipients(p_session_id) r ON (r.kind, r.id) = (i.recipient_kind, i.recipient_id)
    WHERE session_id = p_session_id AND revoked_at IS NULL AND i.selected AND r.automatic
      AND (((p_retry_id IS NULL OR i.id = p_retry_id) AND delivery_status = 'pending')
        OR (i.id = p_retry_id AND (delivery_status IN ('failed', 'missing_contact') OR EXISTS (
          SELECT 1 FROM public.messages m WHERE m.id = sms_message_id AND m.status IN ('FAILED', 'UNDELIVERED', 'CANCELED')
        )))
        OR ((p_retry_id IS NULL OR i.id = p_retry_id) AND delivery_status = 'sending' AND delivery_lease_until <= now()))
    ORDER BY i.id FOR UPDATE OF i SKIP LOCKED LIMIT 12
  )
  UPDATE public.manual_meeting_invitations i SET delivery_status = 'sending', delivery_lease_until = now() + interval '2 minutes'
  FROM targets WHERE i.id = targets.id RETURNING i.*;
$$;

CREATE FUNCTION public.select_manual_meeting_invitation(p_session_id uuid, p_invitation_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_recipient record;
BEGIN
  PERFORM 1 FROM public.sessions WHERE id = p_session_id AND status = 'ACTIVE'
    AND calendar_tombstone_until IS NULL AND deleted_at IS NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT r.* INTO v_recipient FROM public.manual_meeting_invitations i
  JOIN public.manual_meetings m ON m.session_id = i.session_id AND m.completed_at IS NULL
  JOIN public.manual_meeting_recipients(p_session_id) r ON (r.kind, r.id) = (i.recipient_kind, i.recipient_id)
  WHERE i.id = p_invitation_id AND i.session_id = p_session_id AND i.revoked_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT v_recipient.automatic THEN
    UPDATE public.manual_meetings SET selected_linked_parents = array_append(selected_linked_parents, v_recipient.id)
    WHERE session_id = p_session_id;
  END IF;
  UPDATE public.manual_meeting_invitations SET selected = true WHERE id = p_invitation_id AND NOT selected;
  RETURN true;
END;
$$;

-- A direct roster write can commit without its browser follow-up. Use active
-- room rows as durable reconciliation work and always take the Session first.
CREATE FUNCTION public.reconcile_manual_meeting_rooms() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_session_id uuid;
BEGIN
  FOR v_session_id IN
    SELECT s.id FROM public.sessions s JOIN public.manual_meeting_rooms room ON room.session_id = s.id
    WHERE room.retired_at IS NULL AND EXISTS (
      SELECT 1 FROM public.manual_meeting_invitations i WHERE i.session_id = s.id AND i.revoked_at IS NULL AND i.selected
      AND NOT EXISTS (SELECT 1 FROM public.manual_meeting_recipients(s.id) r
        WHERE (r.kind, r.id) = (i.recipient_kind, i.recipient_id) AND r.automatic)
    ) ORDER BY s.id FOR NO KEY UPDATE OF s SKIP LOCKED LIMIT 12
  LOOP
    PERFORM private.sync_manual_meeting_invitations(v_session_id);
  END LOOP;
END;
$$;

CREATE FUNCTION public.queue_manual_meeting_text(
  p_invitation_id uuid, p_revision uuid, p_conversation_id uuid, p_phone text, p_body text
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_invitation public.manual_meeting_invitations%ROWTYPE;
  v_message_id uuid;
BEGIN
  SELECT * INTO v_invitation FROM public.manual_meeting_invitations
  WHERE id = p_invitation_id AND delivery_revision = p_revision AND revoked_at IS NULL AND selected AND delivery_status = 'sending'
  FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.manual_meeting_recipients(v_invitation.session_id) r
    WHERE (r.kind, r.id) = (v_invitation.recipient_kind, v_invitation.recipient_id) AND r.automatic
  ) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.messages WHERE id = v_invitation.sms_message_id AND status NOT IN ('FAILED', 'UNDELIVERED', 'CANCELED')) THEN
    RETURN v_invitation.sms_message_id;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.conversations c JOIN public.contacts person ON person.id = c.contact_id
    JOIN public.owned_numbers sender ON sender.id = c.owned_number_id
    WHERE c.id = p_conversation_id AND NOT c.is_group_chat AND c.status IN ('OPEN', 'SNOOZED')
      AND person.phone_e164 = p_phone AND NOT person.is_opted_out AND person.retired_at IS NULL AND sender.provider = 'TWILIO'
  ) THEN RAISE EXCEPTION 'No deliverable text contact'; END IF;
  INSERT INTO public.messages (conversation_id, direction, body, to_number_e164, status, scheduled_at, manual_meeting_invitation_id)
  VALUES (p_conversation_id, 'OUTBOUND', p_body, p_phone, 'SCHEDULED', now(), v_invitation.id) RETURNING id INTO v_message_id;
  UPDATE public.manual_meeting_invitations SET sms_message_id = v_message_id WHERE id = v_invitation.id;
  RETURN v_message_id;
END;
$$;

CREATE FUNCTION private.cancel_stale_manual_meeting_text() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.messages SET status = 'CANCELED' WHERE id = OLD.sms_message_id AND status = 'SCHEDULED';
  NEW.sms_message_id := NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cancel_stale_manual_meeting_text BEFORE UPDATE OF revoked_at, delivery_revision ON public.manual_meeting_invitations
FOR EACH ROW WHEN (OLD.sms_message_id IS NOT NULL AND (OLD.revoked_at, OLD.delivery_revision)
  IS DISTINCT FROM (NEW.revoked_at, NEW.delivery_revision)) EXECUTE FUNCTION private.cancel_stale_manual_meeting_text();

CREATE FUNCTION private.guard_manual_meeting_text_dispatch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.manual_meeting_invitations i
    JOIN public.sessions s ON s.id = i.session_id AND s.status = 'ACTIVE' AND s.deleted_at IS NULL AND s.calendar_tombstone_until IS NULL
    JOIN public.manual_meetings m ON m.session_id = s.id AND m.completed_at IS NULL
    JOIN LATERAL public.manual_meeting_recipients(s.id) r ON (r.kind, r.id) = (i.recipient_kind, i.recipient_id)
    LEFT JOIN public.students student ON r.kind = 'student' AND student.id = r.id
    LEFT JOIN public.parents parent ON r.kind = 'parent' AND parent.id = r.id
    LEFT JOIN public.staff staff ON r.kind = 'staff' AND staff.id = r.id
    WHERE i.id = OLD.manual_meeting_invitation_id AND i.revoked_at IS NULL AND i.selected AND r.automatic AND i.sms_message_id = OLD.id
      AND btrim(COALESCE(student.phone, parent.phone, staff.phone_number)) = NEW.to_number_e164
  ) THEN
    NEW.status := 'CANCELED';
    NEW.scheduled_dispatch_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_manual_meeting_text_dispatch BEFORE UPDATE OF status ON public.messages
FOR EACH ROW WHEN (OLD.manual_meeting_invitation_id IS NOT NULL AND OLD.status = 'SCHEDULED' AND NEW.status = 'SENDING')
EXECUTE FUNCTION private.guard_manual_meeting_text_dispatch();

-- A generic message retry would copy the prior destination. Meeting retries
-- must resolve the current recipient and use the guarded scheduled claim.
CREATE FUNCTION private.require_manual_meeting_text_retry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.messages WHERE id = NEW.resent_from_message_id AND manual_meeting_invitation_id IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Retry delivery from the meeting.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER require_manual_meeting_text_retry BEFORE INSERT ON public.messages
FOR EACH ROW WHEN (NEW.resent_from_message_id IS NOT NULL) EXECUTE FUNCTION private.require_manual_meeting_text_retry();

REVOKE ALL ON FUNCTION public.manual_meeting_host(uuid, uuid, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_manual_meeting_invitations(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_manual_meeting_text(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manual_meeting_host(uuid, uuid, text, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_manual_meeting_invitations(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_manual_meeting_text(uuid, uuid, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.select_manual_meeting_invitation(uuid, uuid), public.reconcile_manual_meeting_rooms() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.select_manual_meeting_invitation(uuid, uuid), public.reconcile_manual_meeting_rooms() TO service_role;

REVOKE ALL ON FUNCTION public.manual_meeting_recipients(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manual_meeting_recipients(uuid) TO service_role;
REVOKE ALL ON FUNCTION private.retire_manual_meeting_room(uuid),
  private.sync_manual_meeting_invitations(uuid, boolean), private.on_manual_meeting_change(),
  private.on_manual_meeting_session_change(), private.revoke_retired_manual_meeting_recipient(),
  private.finish_manual_meeting_from_log(), private.cancel_stale_manual_meeting_text(),
  private.guard_manual_meeting_text_dispatch(), private.require_manual_meeting_text_retry() FROM PUBLIC, anon, authenticated, service_role;
