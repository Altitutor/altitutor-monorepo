"""Real concurrent public booking RPC requests, only inside the owned DB lease."""
import concurrent.futures
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import threading
import urllib.error
import urllib.parse
import urllib.request


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("owned_database", ROOT / "scripts/owned_database.py")
owned = importlib.util.module_from_spec(spec)
spec.loader.exec_module(owned)


def main():
    workdir, project = owned.verify_inner(ROOT, os.environ.get("ALTITUTOR_TEST_DB_MANIFEST"))
    database_id = owned.container(workdir, project)[0]
    _, _, _, api_port = owned.configuration(workdir)
    api_url = os.environ["SUPABASE_URL"]
    parsed = urllib.parse.urlparse(api_url)
    assert parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    assert str(parsed.port) == api_port and not parsed.username and not parsed.password
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]

    def rpc_request(function, payload, barrier):
        request = urllib.request.Request(
            api_url + "/rest/v1/rpc/" + function,
            data=json.dumps(payload).encode(),
            headers={"apikey": key, "Authorization": "Bearer " + key, "Content-Type": "application/json"},
        )
        barrier.wait(timeout=10)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def sql(statement):
        result = subprocess.run(
            ["docker", "exec", "-i", database_id, "psql", "-U", "postgres", "-d", "postgres",
             "-v", "ON_ERROR_STOP=1", "-Atq"],
            input=statement, text=True, capture_output=True,
        )
        if result.returncode:
            raise AssertionError("Disposable concurrency fixture SQL failed: " + result.stderr.strip())
        return result.stdout.strip()

    emails = [f"shift-concurrency-{round_number}-{index}@example.test"
              for round_number in range(2) for index in range(3)]
    emails.append('shift-concurrency-reservation-race@example.test')
    quoted_emails = ",".join("'" + email + "'" for email in emails)
    original_buffer = sql("SELECT setting_value FROM public.booking_settings WHERE setting_key='booking_buffer_minutes';")
    assert original_buffer.isdigit()
    try:
        sql("""
          BEGIN;
          INSERT INTO auth.users(id) VALUES
            ('bc212000-0000-4000-8000-000000000001'), ('bc212000-0000-4000-8000-000000000002');
          INSERT INTO public.staff(id,user_id,first_name,last_name,role,status) VALUES
            ('bc212000-0000-4000-8000-000000000011','bc212000-0000-4000-8000-000000000001','Concurrent','One','ADMINSTAFF','ACTIVE'),
            ('bc212000-0000-4000-8000-000000000012','bc212000-0000-4000-8000-000000000002','Concurrent','Two','TUTOR','ACTIVE');
          INSERT INTO public.sessions(id,type,start_at,end_at,status) VALUES (
            'bc212000-0000-4000-8000-000000000021','ADMIN_SHIFT',
            (((current_date+300)::text || ' 10:00')::timestamp AT TIME ZONE public.scheduling_venue_timezone())
              - private.booking_shift_edge_buffer(),
            (((current_date+300)::text || ' 12:00')::timestamp AT TIME ZONE public.scheduling_venue_timezone())
              + private.booking_shift_edge_buffer(),'ACTIVE');
          INSERT INTO public.sessions_staff(session_id,staff_id,type) VALUES
            ('bc212000-0000-4000-8000-000000000021','bc212000-0000-4000-8000-000000000011','MAIN_TUTOR'),
            ('bc212000-0000-4000-8000-000000000021','bc212000-0000-4000-8000-000000000012','MAIN_TUTOR');
          UPDATE public.booking_settings SET setting_value='0' WHERE setting_key='booking_buffer_minutes';
          CREATE FUNCTION private.test_delay_shift_booking() RETURNS trigger LANGUAGE plpgsql AS $body$
          BEGIN
            IF NEW.staff_id IN ('bc212000-0000-4000-8000-000000000011','bc212000-0000-4000-8000-000000000012')
              AND EXISTS (SELECT 1 FROM public.sessions WHERE id=NEW.session_id AND type IN ('TRIAL_SESSION','SUBSIDY_INTERVIEW'))
            THEN PERFORM pg_sleep(0.3); END IF;
            RETURN NEW;
          END;
          $body$;
          CREATE TRIGGER test_delay_shift_booking BEFORE INSERT ON public.sessions_staff
            FOR EACH ROW EXECUTE FUNCTION private.test_delay_shift_booking();
          CREATE FUNCTION private.test_delay_shift_hold() RETURNS trigger LANGUAGE plpgsql AS $body$
          BEGIN
            IF NEW.staff_id IN ('bc212000-0000-4000-8000-000000000011','bc212000-0000-4000-8000-000000000012')
            THEN PERFORM pg_sleep(0.3); END IF;
            RETURN NEW;
          END;
          $body$;
          CREATE TRIGGER test_delay_shift_hold BEFORE INSERT ON public.slot_reservations
            FOR EACH ROW EXECUTE FUNCTION private.test_delay_shift_hold();
          COMMIT;
        """)
        for round_number, kinds in enumerate([
            ["TRIAL_SESSION"] * 3,
            ["TRIAL_SESSION", "SUBSIDY_INTERVIEW", "SUBSIDY_INTERVIEW"],
        ]):
            start = sql(f"SELECT (((current_date+300)::text || ' 10:00')::timestamp AT TIME ZONE public.scheduling_venue_timezone()) + interval '{round_number * 30} minutes';")
            end = sql(f"SELECT (((current_date+300)::text || ' 10:30')::timestamp AT TIME ZONE public.scheduling_venue_timezone()) + interval '{round_number * 30} minutes';")
            barrier = threading.Barrier(3)

            def book(index):
                payload = {
                    "p_student_first_name": "Concurrency", "p_student_last_name": str(index),
                    "p_student_email": emails[round_number * 3 + index], "p_student_phone": None,
                    "p_curriculum": "SACE", "p_session_type": kinds[index], "p_start_at": start, "p_end_at": end,
                }
                return rpc_request("create_public_trial_booking", payload, barrier)

            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
                outcomes = list(executor.map(book, range(3)))
            successes = [body for status, body in outcomes if status == 200]
            failures = [body for status, body in outcomes if status != 200]
            assert len(successes) == 2 and len(failures) == 1, "Expected two bookings and one capacity rejection"
            assert failures[0].get("code") == "P0001" and failures[0].get("message") == "No staff available for this slot"
            counts = json.loads(sql(f"""
              SELECT jsonb_build_object('bookings',count(*),'staff',count(DISTINCT assignment.staff_id))
              FROM public.sessions session JOIN public.sessions_staff assignment ON assignment.session_id=session.id
              WHERE session.start_at='{start}'::timestamptz AND session.type IN ('TRIAL_SESSION','SUBSIDY_INTERVIEW')
                AND session.status='ACTIVE' AND NOT assignment.planned_absence;
            """))
            assert counts == {"bookings": 2, "staff": 2}, "Each concurrent booking must have its own shift staff member"
            print(f"PASS: concurrent {'trials' if round_number == 0 else 'mixed trials/subsidies'}: two bookings, two staff, one capacity rejection")
        assert sql(f"SELECT count(*) FROM public.students WHERE email IN ({quoted_emails});") == "4", "Failed bookings must roll back their student profiles"
        for round_number, participants in enumerate([["hold", "hold", "booking"], ["hold"] * 3]):
            start = sql(f"SELECT (((current_date+300)::text || ' 11:00')::timestamp AT TIME ZONE public.scheduling_venue_timezone()) + interval '{round_number * 30} minutes';")
            end = sql(f"SELECT (((current_date+300)::text || ' 11:30')::timestamp AT TIME ZONE public.scheduling_venue_timezone()) + interval '{round_number * 30} minutes';")
            barrier = threading.Barrier(3)

            def reserve_or_book(index):
                if participants[index] == "hold":
                    function = "reserve_booking_slot"
                    payload = {"p_start_at": start, "p_end_at": end, "p_session_type": "TRIAL_SESSION",
                               "p_reserved_by": "bc212000-0000-4000-8000-000000000001"}
                else:
                    function = "create_public_trial_booking"
                    payload = {"p_student_first_name": "Reservation", "p_student_last_name": "Race",
                               "p_student_email": emails[-1], "p_student_phone": None, "p_curriculum": "SACE",
                               "p_session_type": "SUBSIDY_INTERVIEW", "p_start_at": start, "p_end_at": end}
                return rpc_request(function, payload, barrier)

            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
                outcomes = list(executor.map(reserve_or_book, range(3)))
            failures = [body for status, body in outcomes if status != 200]
            assert len(failures) == 1 and failures[0].get("message") == "No staff available for this slot", "Holds and bookings share two places"
            counts = json.loads(sql(f"""
              WITH capacity AS (
                SELECT assignment.staff_id FROM public.sessions session
                  JOIN public.sessions_staff assignment ON assignment.session_id=session.id
                WHERE session.start_at='{start}'::timestamptz AND session.type IN ('TRIAL_SESSION','SUBSIDY_INTERVIEW')
                  AND session.status='ACTIVE' AND NOT assignment.planned_absence
                UNION ALL
                SELECT staff_id FROM public.slot_reservations WHERE start_at='{start}'::timestamptz AND expires_at>now()
              ) SELECT jsonb_build_object('places',count(*),'staff',count(DISTINCT staff_id)) FROM capacity;
            """))
            assert counts == {"places": 2, "staff": 2}, "Concurrent holds and bookings must claim distinct staff"
            print(f"PASS: concurrent {'holds and booking' if round_number == 0 else 'holds'}: two places, two staff, one capacity rejection")
    finally:
        sql(f"""
          BEGIN;
          SELECT set_config('request.jwt.claims',
            '{{"role":"authenticated","sub":"bc212000-0000-4000-8000-000000000001"}}',true);
          DROP TRIGGER IF EXISTS test_delay_shift_booking ON public.sessions_staff;
          DROP FUNCTION IF EXISTS private.test_delay_shift_booking();
          DROP TRIGGER IF EXISTS test_delay_shift_hold ON public.slot_reservations;
          DROP FUNCTION IF EXISTS private.test_delay_shift_hold();
          DELETE FROM public.slot_reservations
            WHERE staff_id IN ('bc212000-0000-4000-8000-000000000011','bc212000-0000-4000-8000-000000000012');
          -- Release fixture capacity; the owned stack disposal removes its data.
          UPDATE public.sessions SET status='INACTIVE' WHERE id='bc212000-0000-4000-8000-000000000021'
            OR id IN (SELECT attendance.session_id FROM public.sessions_students attendance
              JOIN public.students student ON student.id=attendance.student_id WHERE student.email IN ({quoted_emails}));
          UPDATE public.staff SET status='INACTIVE'
            WHERE id IN ('bc212000-0000-4000-8000-000000000011','bc212000-0000-4000-8000-000000000012');
          UPDATE public.booking_settings SET setting_value='{original_buffer}' WHERE setting_key='booking_buffer_minutes';
          COMMIT;
        """)


if __name__ == "__main__":
    main()
