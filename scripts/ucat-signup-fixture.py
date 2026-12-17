#!/usr/bin/env python3
"""Execute the fixed signup-to-live fixture phases against an owned database."""
import os
import subprocess
import sys
from pathlib import Path

import owned_database as owned

ROOT = Path(__file__).resolve().parent.parent
SESSION = '50000000-0000-0000-0000-000000000005'
TUTOR = '00000000-0000-0000-0000-000000000010'
STUDENT = '10000000-0000-0000-0000-000000000001'
RESET_SIGNUP = f"UPDATE public.students SET ucat_signup_completed_at=NULL, ucat_onboarding_completed_at=NULL WHERE id='{STUDENT}';"
PHASES = {
    'setup': f"""
DELETE FROM public.student_question_attempts WHERE live_session_id='{SESSION}';
DELETE FROM public.student_question_set_attempts WHERE live_session_id='{SESSION}';
DELETE FROM public.ucat_live_student_mock_attempts WHERE session_id='{SESSION}';
DELETE FROM public.student_ucat_mock_attempts WHERE live_session_id='{SESSION}';
DELETE FROM public.student_practice_sessions WHERE live_session_id='{SESSION}';
DELETE FROM public.ucat_live_student_presence WHERE session_id='{SESSION}';
DELETE FROM public.ucat_live_session_presence WHERE session_id='{SESSION}';
DELETE FROM public.ucat_live_sessions WHERE session_id='{SESSION}';
UPDATE public.students SET ucat_signup_completed_at=now(), ucat_onboarding_completed_at=now(), onboarding_progress=COALESCE(onboarding_progress, '{{}}'::jsonb) - 'ucat-guided-sampler-decided' WHERE id='{STUDENT}';
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('{SESSION}', '{STUDENT}') ON CONFLICT (session_id, student_id) DO NOTHING;
UPDATE public.sessions SET subject_id=(SELECT id FROM public.subjects WHERE name='UCAT' LIMIT 1),start_at=now()+interval '20 days',end_at=now()+interval '20 days 90 minutes' WHERE id='{SESSION}';
SELECT public.ucat_live_replace_attachments('{TUTOR}','{SESSION}',jsonb_build_array(jsonb_build_object('resource_kind','set','resource_id',(SELECT id FROM public.question_sets WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1))));
SELECT public.ucat_live_join('{TUTOR}','{SESSION}'); SELECT public.ucat_live_start('{TUTOR}','{SESSION}');
""",
    'block': f"SELECT id FROM public.ucat_live_session_blocks WHERE session_id='{SESSION}' ORDER BY position LIMIT 1;",
    'incomplete': f"INSERT INTO public.student_product_acquisition_attributions (student_id, product, self_reported_sources, self_reported_at) VALUES ('{STUDENT}', 'UCAT_WEB', ARRAY['friend_or_classmate'], now()) ON CONFLICT (student_id, product) DO UPDATE SET self_reported_sources=EXCLUDED.self_reported_sources, self_reported_at=EXCLUDED.self_reported_at; {RESET_SIGNUP}",
    'incomplete-again': RESET_SIGNUP,
    'remove': f"DELETE FROM public.sessions_students WHERE session_id='{SESSION}' AND student_id='{STUDENT}';",
}


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in PHASES:
        raise SystemExit('Choose a fixed signup SQL phase')
    if any(key.startswith('PG') for key in os.environ):
        raise SystemExit('Inherited libpq settings are forbidden')
    manifest = os.environ.get('ALTITUTOR_TEST_DB_MANIFEST')
    workdir, project = owned.verify_inner(ROOT, manifest)
    container = owned.container(workdir, project)[0]
    command = ['docker', 'exec', '-i', container, 'env', '-i', 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'psql', '-X', '-At', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
    result = subprocess.run(command, input=PHASES[sys.argv[1]], text=True, capture_output=True)
    after_workdir, after_project = owned.verify_inner(ROOT, manifest)
    if (workdir, project) != (after_workdir, after_project) or owned.container(workdir, project)[0] != container:
        raise SystemExit('Owned database identity changed during signup phase')
    if result.returncode:
        sys.stderr.write(result.stderr)
        raise SystemExit(result.returncode)
    if sys.argv[1] == 'block':
        value = result.stdout.strip()
        if not value or '\n' in value:
            raise SystemExit('Signup fixture must have one current block')
        print(value)


if __name__ == '__main__':
    main()
