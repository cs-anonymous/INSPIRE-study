FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    INSPIRE_STUDY_DATA_DIR=/app/data

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY server.py README.md THIRD_PARTY_NOTICES.md .
COPY test.html case-study.html results.html .
COPY app.js case-study.js results.js performanceTimeline.js scoreNoteAlignment.js .
COPY styles.css case-study.css results.css study-data.json .
COPY ASAP23 ./ASAP23
COPY PC50 ./PC50
COPY assets ./assets
COPY vendor ./vendor
COPY case-study ./case-study

RUN mkdir -p /app/data

EXPOSE 8000

CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8000"]
