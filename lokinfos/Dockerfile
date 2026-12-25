FROM python:3.13-alpine

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 LOKINFOS_DATA=/config/data

WORKDIR /app
COPY app.py ecos.py ./
COPY web ./web

HEALTHCHECK --interval=60s --timeout=10s --start-period=20s \
  CMD wget -q -O /dev/null http://127.0.0.1:8099/api/ping || exit 1

CMD ["python", "app.py", "--addon"]
