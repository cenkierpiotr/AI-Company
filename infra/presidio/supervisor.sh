#!/bin/sh
# Supervisor procesow core: Presidio (sidecar Python) i aplikacja Node. Presidio jest opcjonalne:
# awaria sidecara nie zatrzymuje core (adapter wraca do regex). Zamkniecie core konczy kontener.
python /opt/presidio/app.py &
PRES=$!
node dist/index.js &
APP=$!
trap 'kill $APP $PRES 2>/dev/null' TERM INT
wait $APP
CODE=$?
kill $PRES 2>/dev/null
exit $CODE
