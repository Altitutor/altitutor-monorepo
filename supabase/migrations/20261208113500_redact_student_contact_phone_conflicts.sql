-- Keep the existing P0001 message pattern for deployed app clients.
-- Both PostgreSQL and the Supabase SDK can log this error before callers handle it.
CREATE OR REPLACE FUNCTION public.sync_student_contact()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  existing_contact_id UUID;
  conflict_student_id UUID;
  conflict_staff_id UUID;
  conflict_parent_id UUID;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  -- On UPDATE: If phone changed, orphan the old contact
  IF TG_OP = 'UPDATE' AND OLD.phone IS DISTINCT FROM NEW.phone THEN
    UPDATE public.contacts
    SET student_id = NULL,
        contact_type = CASE
          WHEN staff_id IS NOT NULL THEN 'STAFF'
          WHEN parent_id IS NOT NULL THEN 'PARENT'
          ELSE 'LEAD'
        END
    WHERE student_id = OLD.id;
  END IF;

  -- If new phone is NULL, we're done
  IF NEW.phone IS NULL THEN
    RETURN NEW;
  END IF;

  -- Check if this phone is already linked to a different person
  SELECT student_id, staff_id, parent_id, id
  INTO conflict_student_id, conflict_staff_id, conflict_parent_id, existing_contact_id
  FROM public.contacts
  WHERE phone_e164 = NEW.phone AND retired_at IS NULL;

  -- If contact exists, check for conflicts
  IF existing_contact_id IS NOT NULL THEN
    -- Check if phone is already used by another student
    IF conflict_student_id IS NOT NULL AND conflict_student_id != NEW.id THEN
      RAISE EXCEPTION 'Phone number [redacted] is already associated with another student (ID: [redacted])';
    END IF;

    -- Check if phone is already used by a staff member
    IF conflict_staff_id IS NOT NULL THEN
      RAISE EXCEPTION 'Phone number [redacted] is already associated with a staff member (ID: [redacted])';
    END IF;

    -- Check if phone is already used by a parent
    IF conflict_parent_id IS NOT NULL THEN
      RAISE EXCEPTION 'Phone number [redacted] is already associated with a parent (ID: [redacted])';
    END IF;

    -- No conflict, update the contact
    UPDATE public.contacts
    SET student_id = NEW.id,
        contact_type = 'STUDENT'
    WHERE id = existing_contact_id;
  ELSE
    -- Create new contact with ON CONFLICT handling for race conditions
    INSERT INTO public.contacts (phone_e164, student_id, contact_type)
    VALUES (NEW.phone, NEW.id, 'STUDENT')
    ON CONFLICT (phone_e164) DO UPDATE
    SET student_id = EXCLUDED.student_id,
        contact_type = EXCLUDED.contact_type
    WHERE contacts.student_id IS NULL AND contacts.retired_at IS NULL;
  END IF;

  RETURN NEW;
END;
$$;
