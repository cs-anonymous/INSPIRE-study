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
        connection.executescript(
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
            );

            CREATE TABLE IF NOT EXISTS responses (
                participant_id TEXT NOT NULL,
                question_number INTEGER NOT NULL,
                corpus TEXT NOT NULL,
                work_rank INTEGER NOT NULL,
                sample_id TEXT NOT NULL,
                work_title TEXT NOT NULL,
                excerpt TEXT NOT NULL,
                audio_label TEXT NOT NULL,
                method TEXT NOT NULL,
                rhythm_rating INTEGER NOT NULL CHECK (rhythm_rating BETWEEN 1 AND 5),
                expression_rating INTEGER NOT NULL CHECK (expression_rating BETWEEN 1 AND 5),
                clip_duration_seconds REAL NOT NULL,
                distinct_listened_seconds REAL NOT NULL,
                playback_seconds REAL NOT NULL,
                playback_finished INTEGER NOT NULL,
                play_count INTEGER NOT NULL,
                question_opened_at TEXT NOT NULL,
                submitted_at TEXT NOT NULL,
                response_seconds REAL NOT NULL,
                PRIMARY KEY (participant_id, question_number, audio_label),
                FOREIGN KEY (participant_id) REFERENCES sessions(id) ON DELETE CASCADE
            );
            '''
        )
        primary_key = [
            row['name'] for row in sorted(
                (row for row in connection.execute('PRAGMA table_info(responses)') if row['pk']),
                key=lambda row: row['pk'],
            )
        ]
        if primary_key == ['participant_id', 'question_number']:
            connection.executescript(
                '''
                ALTER TABLE responses RENAME TO responses_before_question_batch;
                CREATE TABLE responses (
                    participant_id TEXT NOT NULL,
                    question_number INTEGER NOT NULL,
                    corpus TEXT NOT NULL,
                    work_rank INTEGER NOT NULL,
                    sample_id TEXT NOT NULL,
                    work_title TEXT NOT NULL,
                    excerpt TEXT NOT NULL,
                    audio_label TEXT NOT NULL,
                    method TEXT NOT NULL,
                    rhythm_rating INTEGER NOT NULL CHECK (rhythm_rating BETWEEN 1 AND 5),
                    expression_rating INTEGER NOT NULL CHECK (expression_rating BETWEEN 1 AND 5),
                    clip_duration_seconds REAL NOT NULL,
                    distinct_listened_seconds REAL NOT NULL,
                    playback_seconds REAL NOT NULL,
                    playback_finished INTEGER NOT NULL,
                    play_count INTEGER NOT NULL,
                    question_opened_at TEXT NOT NULL,
                    submitted_at TEXT NOT NULL,
                    response_seconds REAL NOT NULL,
                    PRIMARY KEY (participant_id, question_number, audio_label),
                    FOREIGN KEY (participant_id) REFERENCES sessions(id) ON DELETE CASCADE
                );
                INSERT INTO responses SELECT * FROM responses_before_question_batch;
                DROP TABLE responses_before_question_batch;
                '''
            )
        connection.commit()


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
    return FileResponse(ROOT / 'test.html')


@app.get('/test.html')
def full_comparison() -> FileResponse:
    return FileResponse(ROOT / 'test.html')


@app.get('/case-study.html')
def case_study() -> FileResponse:
    return FileResponse(ROOT / 'case-study.html')


@app.get('/results.html')
def results_page() -> FileResponse:
    return FileResponse(ROOT / 'results.html')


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
    labels = {response.audio_label for response in payload.responses}
    if len(questions) != 1 or len(samples) != 1 or labels != {f'Audio {label}' for label in 'ABCDEF'}:
        raise HTTPException(status_code=400, detail='A submitted question must contain all six audio ratings for one work.')
    try:
        with closing(connect_database()) as connection:
            save_session_record(connection, payload.session)
            for response in payload.responses:
                connection.execute(
                    '''
                    INSERT INTO responses (
                        participant_id, question_number, corpus, work_rank, sample_id, work_title,
                        excerpt, audio_label, method, rhythm_rating, expression_rating,
                        clip_duration_seconds, distinct_listened_seconds, playback_seconds,
                        playback_finished, play_count, question_opened_at, submitted_at,
                        response_seconds
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(participant_id, question_number, audio_label) DO UPDATE SET
                        corpus = excluded.corpus,
                        work_rank = excluded.work_rank,
                        sample_id = excluded.sample_id,
                        work_title = excluded.work_title,
                        excerpt = excluded.excerpt,
                        method = excluded.method,
                        rhythm_rating = excluded.rhythm_rating,
                        expression_rating = excluded.expression_rating,
                        clip_duration_seconds = excluded.clip_duration_seconds,
                        distinct_listened_seconds = excluded.distinct_listened_seconds,
                        playback_seconds = excluded.playback_seconds,
                        playback_finished = excluded.playback_finished,
                        play_count = excluded.play_count,
                        question_opened_at = excluded.question_opened_at,
                        submitted_at = excluded.submitted_at,
                        response_seconds = excluded.response_seconds
                    ''',
                    (
                        payload.participant_id, response.question_number, response.corpus,
                        response.rank, response.sample_id, response.title, response.excerpt,
                        response.audio_label, response.method, response.rhythm_rating,
                        response.expression_rating, response.clip_duration_seconds,
                        response.distinct_listened_seconds, response.playback_seconds,
                        int(response.playback_finished), response.play_count,
                        response.question_opened_at, response.submitted_at, response.response_seconds,
                    ),
                )
            connection.commit()
    except sqlite3.IntegrityError as error:
        raise HTTPException(status_code=409, detail='The participant session is unavailable.') from error
    return {'saved': True}


@app.get('/api/results')
def results() -> dict[str, list[dict[str, Any]]]:
    with closing(connect_database()) as connection:
        sessions = [dict(row) for row in connection.execute(
            '''
            SELECT s.*, COUNT(DISTINCT r.question_number) AS response_count
            FROM sessions AS s LEFT JOIN responses AS r ON r.participant_id = s.id
            GROUP BY s.id HAVING COUNT(r.question_number) > 0 ORDER BY s.started_at DESC
            '''
        )]
        responses = [dict(row) for row in connection.execute(
            'SELECT * FROM responses ORDER BY submitted_at DESC'
        )]
    return {'sessions': sessions, 'responses': responses}


@app.get('/api/export.csv')
def export_csv() -> Response:
    fieldnames = [
        'participant_id', 'session_status', 'music_experience', 'session_started_at',
        'session_completed_at', 'session_wall_clock_seconds', 'question_number', 'corpus',
        'work_rank', 'sample_id', 'work_title', 'excerpt', 'anonymous_audio_label', 'method',
        'rhythm_naturalness_1_to_5', 'expressiveness_1_to_5', 'clip_duration_seconds',
        'distinct_listened_seconds', 'total_played_seconds', 'playback_finished', 'play_count',
        'question_opened_at', 'submitted_at', 'question_response_seconds',
    ]
    output = io.StringIO(newline='')
    writer = csv.DictWriter(output, fieldnames=fieldnames, extrasaction='ignore')
    writer.writeheader()
    with closing(connect_database()) as connection:
        rows = connection.execute(
            '''
            SELECT
                r.participant_id, s.status AS session_status, s.experience AS music_experience,
                s.started_at AS session_started_at, s.completed_at AS session_completed_at,
                s.wall_clock_seconds AS session_wall_clock_seconds,
                r.question_number, r.corpus, r.work_rank, r.sample_id, r.work_title, r.excerpt,
                r.audio_label AS anonymous_audio_label, r.method,
                r.rhythm_rating AS rhythm_naturalness_1_to_5,
                r.expression_rating AS expressiveness_1_to_5, r.clip_duration_seconds,
                r.distinct_listened_seconds, r.playback_seconds AS total_played_seconds,
                r.playback_finished, r.play_count, r.question_opened_at, r.submitted_at,
                r.response_seconds AS question_response_seconds
            FROM responses AS r JOIN sessions AS s ON s.id = r.participant_id
            ORDER BY r.participant_id, r.question_number
            '''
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
    'study-data.json', 'styles.css', 'case-study.css', 'app.js', 'case-study.js',
    'results.css', 'results.js', 'scoreViewer.js', 'performanceTimeline.js', 'scoreNoteAlignment.js',
):
    app.add_api_route(
        f'/{filename}',
        lambda filename=filename: FileResponse(ROOT / filename),
        methods=['GET'],
        name=f'static-{filename}',
    )
