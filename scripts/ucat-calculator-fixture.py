#!/usr/bin/env python3
"""Run only the calculator journey's fixed SQL phases inside an owned database."""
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


def set_for(section):
    return f"(SELECT qs.id FROM public.question_sets qs JOIN public.question_stems_question_sets m ON m.question_set_id=qs.id JOIN public.question_stems st ON st.id=m.question_stem_id JOIN public.ucat_sections sec ON sec.id=st.section_id WHERE qs.status='published' AND qs.deleted_at IS NULL AND sec.name='{section}' ORDER BY qs.id LIMIT 1)"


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
SELECT public.ucat_live_replace_attachments('{TUTOR}','{SESSION}',jsonb_build_array(jsonb_build_object('resource_kind','set','resource_id',{set_for('Quantitative Reasoning')}),jsonb_build_object('resource_kind','set','resource_id',{set_for('Verbal Reasoning')}),jsonb_build_object('resource_kind','mock','resource_id',(SELECT id FROM public.ucat_mocks WHERE status='published' AND deleted_at IS NULL ORDER BY id LIMIT 1))));
SELECT public.ucat_live_join('{TUTOR}','{SESSION}'); SELECT public.ucat_live_start('{TUTOR}','{SESSION}');
"""
mock_where = f"session_id='{SESSION}' AND block_id={block(2)} AND student_id='{STUDENT}'"
set_where = f"session_id='{SESSION}' AND block_id={block(0)} AND student_id='{STUDENT}'"
PHASES = {
    'setup': setup,
    'snapshot-set': f"SELECT deadline_at::text||'|'||responses::text FROM public.ucat_live_student_set_attempts WHERE {set_where};",
    'expire-set': f"UPDATE public.ucat_live_student_set_attempts SET deadline_at=clock_timestamp()-interval '1 minute' WHERE {set_where};",
    'move-vr': move(1),
    'move-mock': move(2),
    'mock-first': f"UPDATE public.ucat_live_student_mock_attempts SET current_segment=(SELECT ordinality-1 FROM jsonb_array_elements(segments) WITH ORDINALITY segment(value,ordinality) WHERE value->>'type'='questions' ORDER BY ordinality LIMIT 1),segment_deadline_at=clock_timestamp()+interval '10 minutes' WHERE {mock_where};",
    'snapshot-mock': f"SELECT segment_deadline_at::text||'|'||responses::text FROM public.ucat_live_student_mock_attempts WHERE {mock_where};",
    'mock-qr': f"UPDATE public.ucat_live_student_mock_attempts SET current_segment=(SELECT segment.ordinality-1 FROM jsonb_array_elements(segments) WITH ORDINALITY segment(value,ordinality) JOIN public.question_stems_question_sets m ON m.question_set_id=(segment.value->>'set_id')::uuid JOIN public.question_stems st ON st.id=m.question_stem_id JOIN public.ucat_sections sec ON sec.id=st.section_id WHERE segment.value->>'type'='questions' AND sec.name='Quantitative Reasoning' ORDER BY segment.ordinality LIMIT 1),segment_deadline_at=clock_timestamp()+interval '10 minutes',current_question_id=NULL WHERE {mock_where};",
    'mock-expire': f"UPDATE public.ucat_live_student_mock_attempts SET current_segment=jsonb_array_length(segments)-1,segment_deadline_at=clock_timestamp()-interval '1 minute' WHERE {mock_where};",
}


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in PHASES:
        raise SystemExit('Choose a fixed calculator SQL phase')
    if any(key.startswith('PG') for key in os.environ):
        raise SystemExit('Inherited libpq settings are forbidden')
    manifest = os.environ.get('ALTITUTOR_TEST_DB_MANIFEST')
    workdir, project = owned.verify_inner(ROOT, manifest)
    container = owned.container(workdir, project)[0]
    command = ['docker', 'exec', '-i', container, 'env', '-i', 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'psql', '-X', '-At', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
    result = subprocess.run(command, input=PHASES[sys.argv[1]], text=True, capture_output=True)
    after_workdir, after_project = owned.verify_inner(ROOT, manifest)
    if (workdir, project) != (after_workdir, after_project) or owned.container(workdir, project)[0] != container:
        raise SystemExit('Owned database identity changed during calculator phase')
    if result.returncode:
        sys.stderr.write(result.stderr)
        raise SystemExit(result.returncode)
    if sys.argv[1].startswith('snapshot-'):
        value = result.stdout.strip()
        if not value or '\n' in value:
            raise SystemExit('Calculator snapshot must name exactly one attempt')
        print(value)


if __name__ == '__main__':
    main()
