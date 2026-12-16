FROM python:3.12-alpine

WORKDIR /opt/imap-check
COPY check_imap.py test_check_imap.py ./
ENTRYPOINT ["python", "/opt/imap-check/check_imap.py"]
