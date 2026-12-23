#!/usr/bin/env python3
"""Run the interrupted-timing journey's fixed phases in an owned database."""
import os
import subprocess
import sys
from pathlib import Path

import owned_database as owned

ROOT = Path(__file__).resolve().parent.parent
SESSION = '50000000-0000-0000-0000-000000000005'
TUTOR = '00000000-0000-0000-0000-000000000010'
STUDENT = '10000000-0000-0000-0000-000000000001'


def block(index):
    return f"(SELECT id FROM public.ucat_live_session_blocks WHERE session_id='{SESSION}' ORDER BY position OFFSET {index} LIMIT 1)"


def move(index):
    return f"SELECT public.ucat_live_join('{TUTOR}','{SESSION}'); SELECT public.ucat_live_move('{TUTOR}','{SESSION}',{block(index)},(SELECT revision FROM public.ucat_live_sessions WHERE session_id='{SESSION}'));"


def where_attempt(index):
    return f"session_id='{SESSION}' AND block_id={block(index)} AND student_id='{STUDENT}'"


setup = f"""
DELETE FROM public.student_question_attempts WHERE live_session_id='{SESSION}';
DELETE FROM public.student_question_set_attempts WHERE live_session_id='{SESSION}';
DELETE FROM public.ucat_live_student_mock_attempts WHERE session_id='{SESSION}';
DELETE FROM public.student_ucat_mock_attempts WHERE live_session_id='{SESSION}';
DELETE FROM public.student_practice_sessions WHERE live_session_id='{SESSION}';
DELETE FROM public.ucat_live_student_presence WHERE session_id='{SESSION}';
DELETE FROM public.ucat_live_session_presence WHERE session_id='{SESSION}';
DELETE FROM public.ucat_live_sessions WHERE session_id='{SESSION}';
UPDATE public.sessions SET subject_id=(SELECT id FROM public.subjects WHERE name='UCAT' LIMIT 1),start_at=now()+interval '20 days',end_at=now()+interval '20 days 90 minutes' WHERE id='{SESSION}';
SELECT public.ucat_live_replace_attachments('{TUTOR}','{SESSION}',jsonb_build_array(jsonb_build_object('resource_kind','set','resource_id',(SELECT id FROM public.question_sets WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)),jsonb_build_object('resource_kind','set','resource_id',(SELECT id FROM public.question_sets WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)),jsonb_build_object('resource_kind','mock','resource_id',(SELECT id FROM public.ucat_mocks WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1)),jsonb_build_object('resource_kind','mock','resource_id',(SELECT id FROM public.ucat_mocks WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1))));
SELECT public.ucat_live_join('{TUTOR}','{SESSION}'); SELECT public.ucat_live_start('{TUTOR}','{SESSION}');
"""
PHASES = {
    'setup': setup,
    'blocks': f"SELECT string_agg(id::text,',' ORDER BY position) FROM public.ucat_live_session_blocks WHERE session_id='{SESSION}';",
    'interrupt-set': move(1) + f"UPDATE public.ucat_live_student_set_attempts SET inactive_since=clock_timestamp()-interval '2 minutes',deadline_at=clock_timestamp()-interval '1 minute' WHERE {where_attempt(0)};" + move(0),
    'move-set': move(1),
    'expire-set': f"UPDATE public.ucat_live_student_set_attempts SET deadline_at=clock_timestamp()-interval '1 minute' WHERE {where_attempt(1)};",
    'move-mock': move(2),
    'position-mock': f"UPDATE public.ucat_live_student_mock_attempts SET current_segment=(SELECT ordinality-1 FROM jsonb_array_elements(segments) WITH ORDINALITY segment(value,ordinality) WHERE value->>'type'='questions' ORDER BY ordinality LIMIT 1),segment_deadline_at=clock_timestamp()+interval '10 minutes' WHERE {where_attempt(2)};",
    'interrupt-mock': move(1) + f"UPDATE public.ucat_live_student_mock_attempts SET inactive_since=clock_timestamp()-interval '24 hours',segment_deadline_at=clock_timestamp()-interval '12 hours' WHERE {where_attempt(2)};" + move(2),
    'move-final-mock': move(3),
    'expire-mock': f"UPDATE public.ucat_live_student_mock_attempts SET current_segment=jsonb_array_length(segments)-1,segment_deadline_at=clock_timestamp()-interval '1 minute' WHERE {where_attempt(3)};",
    'end': f"SELECT public.ucat_live_join('{TUTOR}','{SESSION}'); SELECT public.ucat_live_end('{TUTOR}','{SESSION}',(SELECT revision FROM public.ucat_live_sessions WHERE session_id='{SESSION}'));",
    'privacy': f"""DO $$ BEGIN
      IF (SELECT count(*) FROM public.ucat_live_student_set_attempts WHERE {where_attempt(0)}) <> 1 OR
         (SELECT count(*) FROM public.ucat_live_student_mock_attempts WHERE {where_attempt(2)}) <> 1 OR
         EXISTS (SELECT 1 FROM public.student_question_set_attempts published JOIN public.ucat_live_student_set_attempts partial ON published.id=partial.id WHERE partial.session_id='{SESSION}' AND partial.block_id={block(0)} AND partial.student_id='{STUDENT}') OR
         EXISTS (SELECT 1 FROM public.student_ucat_mock_attempts published JOIN public.ucat_live_student_mock_attempts partial ON published.id=partial.id WHERE partial.session_id='{SESSION}' AND partial.block_id={block(2)} AND partial.student_id='{STUDENT}')
      THEN RAISE EXCEPTION 'Partial attempts unexpectedly published or missing'; END IF;
    END $$;""",
}


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in PHASES:
        raise SystemExit('Choose a fixed interrupted-timing SQL phase')
    if any(key.startswith('PG') for key in os.environ):
        raise SystemExit('Inherited libpq settings are forbidden')
    manifest = os.environ.get('ALTITUTOR_TEST_DB_MANIFEST')
    workdir, project = owned.verify_inner(ROOT, manifest)
    container = owned.container(workdir, project)[0]
    command = ['docker', 'exec', '-i', container, 'env', '-i', 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'psql', '-X', '-At', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
    result = subprocess.run(command, input=PHASES[sys.argv[1]], text=True, capture_output=True)
    after_workdir, after_project = owned.verify_inner(ROOT, manifest)
    if (workdir, project) != (after_workdir, after_project) or owned.container(workdir, project)[0] != container:
        raise SystemExit('Owned database identity changed during interrupted-timing phase')
    if result.returncode:
        sys.stderr.write(result.stderr)
        raise SystemExit(result.returncode)
    if sys.argv[1] == 'blocks':
        value = result.stdout.strip()
        if len(value.split(',')) != 4:
            raise SystemExit('Expected exactly four timing blocks')
        print(value)


if __name__ == '__main__':
    main()
