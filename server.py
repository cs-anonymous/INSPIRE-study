from __future__ import annotations

import csv
import io
import json
import os
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field


ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get('INSPIRE_STUDY_DATA_DIR', ROOT / 'data'))
DATABASE_PATH = DATA_DIR / 'responses.sqlite3'
METHODS = ('Human', 'ScorePerformer', 'VirtuosoNet', 'PianoTransformer', 'PianoFlow', 'INSPIRE')
METHOD_COLUMNS = {
    'Human': 'human',
    'ScorePerformer': 'score_performer',
    'VirtuosoNet': 'virtuoso_net',
    'PianoTransformer': 'piano_transformer',
    'PianoFlow': 'piano_flow',
    'INSPIRE': 'inspire',
}
RATING_COLUMNS = tuple(
    f'{prefix}_{dimension}_rating'
    for prefix in METHOD_COLUMNS.values()
    for dimension in ('tempo', 'expression')
)

app = FastAPI(title='INSPIRE Listening Study')


def connect_database() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute('PRAGMA foreign_keys = ON')
    connection.execute('PRAGMA busy_timeout = 30000')
    return connection


def initialize_database() -> None:
    with closing(connect_database()) as connection:
        connection.execute('PRAGMA journal_mode = WAL')
        connection.execute(
            '''
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                status TEXT NOT NULL,
                experience TEXT NOT NULL,
                started_at TEXT NOT NULL,
                completed_at TEXT,
                wall_clock_seconds REAL,
                total_questions INTEGER NOT NULL,
                events_json TEXT NOT NULL DEFAULT '[]',
                updated_at TEXT NOT NULL
            )
            '''
        )
        columns = {
            row['name'] for row in connection.execute('PRAGMA table_info(responses)')
        }
        if columns and set(RATING_COLUMNS).issubset(columns):
            connection.commit()
            return

        legacy_rows = []
        if columns:
            legacy_rows = [dict(row) for row in connection.execute('SELECT * FROM responses')]
            connection.execute('ALTER TABLE responses RENAME TO responses_before_question_wide')

        rating_definitions = ', '.join(
            f'{column} INTEGER CHECK ({column} BETWEEN 1 AND 5 OR {column} IS NULL)'
            for column in RATING_COLUMNS
        )
        connection.execute(
            f'''
            CREATE TABLE responses (
                participant_id TEXT NOT NULL,
                question_number INTEGER NOT NULL,
                corpus TEXT NOT NULL,
                work_rank INTEGER NOT NULL,
                sample_id TEXT NOT NULL,
                work_title TEXT NOT NULL,
                excerpt TEXT NOT NULL,
                {rating_definitions},
                clip_duration_seconds REAL NOT NULL DEFAULT 0,
                distinct_listened_seconds REAL NOT NULL DEFAULT 0,
                playback_seconds REAL NOT NULL DEFAULT 0,
                response_seconds REAL NOT NULL DEFAULT 0,
                question_opened_at TEXT NOT NULL,
                submitted_at TEXT NOT NULL,
                PRIMARY KEY (participant_id, question_number),
                FOREIGN KEY (participant_id) REFERENCES sessions(id) ON DELETE CASCADE
            )
            '''
        )
        if legacy_rows:
            migrate_legacy_responses(connection, legacy_rows)
            connection.execute('DROP TABLE responses_before_question_wide')
        connection.commit()


def migrate_legacy_responses(
    connection: sqlite3.Connection,
    legacy_rows: list[dict[str, Any]],
) -> None:
    groups: dict[tuple[str, int], list[dict[str, Any]]] = {}
    for row in legacy_rows:
        groups.setdefault((row['participant_id'], row['question_number']), []).append(row)

    columns = (
        'participant_id', 'question_number', 'corpus', 'work_rank', 'sample_id',
        'work_title', 'excerpt', *RATING_COLUMNS, 'clip_duration_seconds',
        'distinct_listened_seconds', 'playback_seconds', 'response_seconds',
        'question_opened_at', 'submitted_at',
    )
    placeholders = ', '.join('?' for _ in columns)
    statement = f"INSERT INTO responses ({', '.join(columns)}) VALUES ({placeholders})"
    for (participant_id, question_number), rows in groups.items():
        first = rows[0]
        ratings: dict[str, int | None] = {column: None for column in RATING_COLUMNS}
        for row in rows:
            prefix = METHOD_COLUMNS.get(row.get('method'))
            if prefix:
                ratings[f'{prefix}_tempo_rating'] = row.get('rhythm_rating')
                ratings[f'{prefix}_expression_rating'] = row.get('expression_rating')
        values = [
            participant_id, question_number, first['corpus'], first['work_rank'],
            first['sample_id'], first['work_title'], first['excerpt'],
            *(ratings[column] for column in RATING_COLUMNS),
            sum(float(row.get('clip_duration_seconds') or 0) for row in rows),
            sum(float(row.get('distinct_listened_seconds') or 0) for row in rows),
            sum(float(row.get('playback_seconds') or 0) for row in rows),
            max(float(row.get('response_seconds') or 0) for row in rows),
            min(row['question_opened_at'] for row in rows),
            max(row['submitted_at'] for row in rows),
        ]
        connection.execute(statement, values)


@app.on_event('startup')
def startup() -> None:
    initialize_database()


def snake_to_camel(value: str) -> str:
    first, *rest = value.split('_')
    return first + ''.join(part.capitalize() for part in rest)


class InputModel(BaseModel):
    model_config = ConfigDict(alias_generator=snake_to_camel, populate_by_name=True)


class SessionUpdate(InputModel):
    id: str = Field(min_length=8, max_length=80)
    status: str = Field(pattern='^(in progress|complete|incomplete)$')
    experience: str = Field(pattern='^(unspecified|none|some|substantial)$')
    started_at: str
    completed_at: str | None = None
    wall_clock_seconds: float | None = Field(default=None, ge=0)
    total_questions: int = Field(gt=0, le=200)
    events: list[dict[str, Any]] = Field(default_factory=list)


class RatingResponse(InputModel):
    question_number: int = Field(ge=1, le=200)
    corpus: str = Field(pattern='^(PC50|ASAP23)$')
    rank: int = Field(ge=1, le=100)
    sample_id: str = Field(min_length=1, max_length=80)
    title: str = Field(max_length=240)
    excerpt: str = Field(max_length=160)
    audio_label: str = Field(pattern='^Audio [A-F]$')
    method: str = Field(pattern='^(Human|ScorePerformer|VirtuosoNet|PianoTransformer|PianoFlow|INSPIRE)$')
    rhythm_rating: int = Field(ge=1, le=5)
    expression_rating: int = Field(ge=1, le=5)
    clip_duration_seconds: float = Field(ge=0, le=600)
    playback_seconds: float = Field(ge=0, le=3600)
    distinct_listened_seconds: float = Field(ge=0, le=3600)
    playback_finished: bool
    play_count: int = Field(ge=1, le=100)
    question_opened_at: str
    submitted_at: str
    response_seconds: float = Field(ge=0, le=86400)


class ResponseSubmission(InputModel):
    participant_id: str = Field(min_length=8, max_length=80)
    responses: list[RatingResponse] = Field(min_length=6, max_length=6)
    session: SessionUpdate


@app.get('/')
def home() -> FileResponse:
    return FileResponse(ROOT / 'test.html', headers={'Cache-Control': 'no-cache'})


@app.get('/test.html')
def full_comparison() -> FileResponse:
    return FileResponse(ROOT / 'test.html', headers={'Cache-Control': 'no-cache'})


@app.get('/case-study.html')
def case_study() -> FileResponse:
    return FileResponse(ROOT / 'case-study.html', headers={'Cache-Control': 'no-cache'})


@app.get('/results.html')
def results_page() -> FileResponse:
    return FileResponse(ROOT / 'results.html', headers={'Cache-Control': 'no-cache'})


def save_session_record(connection: sqlite3.Connection, payload: SessionUpdate) -> None:
    now = datetime.now(timezone.utc).isoformat()
    connection.execute(
        '''
        INSERT INTO sessions (
            id, status, experience, started_at, completed_at, wall_clock_seconds,
            total_questions, events_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            experience = excluded.experience,
            completed_at = COALESCE(excluded.completed_at, sessions.completed_at),
            wall_clock_seconds = COALESCE(excluded.wall_clock_seconds, sessions.wall_clock_seconds),
            total_questions = excluded.total_questions,
            events_json = excluded.events_json,
            updated_at = excluded.updated_at
        ''',
        (
            payload.id, payload.status, payload.experience, payload.started_at,
            payload.completed_at, payload.wall_clock_seconds, payload.total_questions,
            json.dumps(payload.events, ensure_ascii=False), now,
        ),
    )


@app.post('/api/sessions')
def save_session(payload: SessionUpdate) -> dict[str, bool]:
    with closing(connect_database()) as connection:
        exists = connection.execute(
            'SELECT 1 FROM responses WHERE participant_id = ? LIMIT 1', (payload.id,),
        ).fetchone()
        if exists:
            save_session_record(connection, payload)
        connection.commit()
    return {'saved': True}


@app.post('/api/responses')
def save_response(payload: ResponseSubmission) -> dict[str, bool]:
    if payload.session.id != payload.participant_id:
        raise HTTPException(status_code=400, detail='The participant session ID does not match.')
    questions = {response.question_number for response in payload.responses}
    samples = {response.sample_id for response in payload.responses}
    methods = {response.method for response in payload.responses}
    labels = {response.audio_label for response in payload.responses}
    if (
        len(questions) != 1
        or len(samples) != 1
        or methods != set(METHODS)
        or len(methods) != len(payload.responses)
        or labels != {f'Audio {label}' for label in 'ABCDEF'}
    ):
        raise HTTPException(status_code=400, detail='A submitted question must contain all six audio ratings for one work.')

    response_by_method = {response.method: response for response in payload.responses}
    first = payload.responses[0]
    ratings = []
    for method in METHODS:
        response = response_by_method[method]
        ratings.extend((response.rhythm_rating, response.expression_rating))
    clip_duration_seconds = sum(response.clip_duration_seconds for response in payload.responses)
    distinct_listened_seconds = sum(response.distinct_listened_seconds for response in payload.responses)
    playback_seconds = sum(response.playback_seconds for response in payload.responses)
    response_seconds = max(response.response_seconds for response in payload.responses)
    question_opened_at = min(response.question_opened_at for response in payload.responses)
    submitted_at = max(response.submitted_at for response in payload.responses)
    columns = (
        'participant_id', 'question_number', 'corpus', 'work_rank', 'sample_id',
        'work_title', 'excerpt', *RATING_COLUMNS, 'clip_duration_seconds',
        'distinct_listened_seconds', 'playback_seconds', 'response_seconds',
        'question_opened_at', 'submitted_at',
    )
    placeholders = ', '.join('?' for _ in columns)
    updates = ', '.join(
        f'{column} = excluded.{column}'
        for column in columns[2:]
    )
    statement = f'''
        INSERT INTO responses ({', '.join(columns)})
        VALUES ({placeholders})
        ON CONFLICT(participant_id, question_number) DO UPDATE SET {updates}
    '''
    values = (
        payload.participant_id, first.question_number, first.corpus, first.rank,
        first.sample_id, first.title, first.excerpt, *ratings,
        clip_duration_seconds, distinct_listened_seconds, playback_seconds,
        response_seconds, question_opened_at, submitted_at,
    )
    try:
        with closing(connect_database()) as connection:
            save_session_record(connection, payload.session)
            connection.execute(statement, values)
            connection.commit()
    except sqlite3.IntegrityError as error:
        raise HTTPException(status_code=409, detail='The participant session is unavailable.') from error
    return {'saved': True}


@app.get('/api/results')
def results() -> dict[str, list[dict[str, Any]]]:
    with closing(connect_database()) as connection:
        responses = [dict(row) for row in connection.execute(
            'SELECT * FROM responses ORDER BY submitted_at DESC, participant_id, question_number'
        )]
    return {'responses': responses}


@app.get('/api/export.csv')
def export_csv() -> Response:
    fieldnames = [
        'participant_id', 'question_number', 'corpus', 'work_rank', 'sample_id',
        'work_title', 'excerpt', *RATING_COLUMNS, 'clip_duration_seconds',
        'distinct_listened_seconds', 'playback_seconds', 'response_seconds',
        'question_opened_at', 'submitted_at',
    ]
    output = io.StringIO(newline='')
    writer = csv.DictWriter(output, fieldnames=fieldnames, extrasaction='ignore')
    writer.writeheader()
    with closing(connect_database()) as connection:
        rows = connection.execute(
            'SELECT * FROM responses ORDER BY participant_id, question_number'
        )
        writer.writerows(dict(row) for row in rows)
    return Response(
        content='\ufeff' + output.getvalue(),
        media_type='text/csv; charset=utf-8',
        headers={'Content-Disposition': 'attachment; filename="inspire-listening-responses.csv"'},
    )


@app.get('/api/export.json')
def export_json() -> JSONResponse:
    data = results()
    return JSONResponse(
        content=data,
        headers={'Content-Disposition': 'attachment; filename="inspire-listening-responses.json"'},
    )


for directory in ('PC50', 'ASAP23', 'assets', 'vendor', 'case-study'):
    app.mount(f'/{directory}', StaticFiles(directory=ROOT / directory), name=directory)

for filename in (
    'study-data.json', 'styles.css', 'case-study.css', 'app.js', 'case-study.js', 'midiPlayback.js',
    'results.css', 'results.js', 'scoreViewer.js', 'performanceTimeline.js', 'scoreNoteAlignment.js',
):
    app.add_api_route(
        f'/{filename}',
        lambda filename=filename: FileResponse(ROOT / filename, headers={'Cache-Control': 'no-cache'}),
        methods=['GET'],
        name=f'static-{filename}',
    )
