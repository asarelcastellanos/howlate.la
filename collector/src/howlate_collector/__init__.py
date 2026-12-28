"""Records where LA Metro's buses and trains actually are.

Four processes, deployed separately and deliberately unable to break each
other. They share no state and never call each other:

    record.py     polls Swiftly and holds both websockets open  continuous
    upload.py     ships finished files to Cloud Storage         continuous
    timetable.py  saves the schedules when Metro changes them   every 6h
    live.py       sends newest positions to the live map        continuous

record and upload speak only through filenames in the spool directory, so if
Cloud Storage is unreachable the recorder neither knows nor cares. Collection
never depends on upload succeeding. live.py only reads the spool, so the map can
fail without either of them noticing.

    routes.py     the lines subscribed to, shared by record and timetable
    spool.py      the file on disk and its lifecycle, shared across units
    log.py        structured logging for all four processes

Nothing here interprets the data. That is the pipeline's job, later, against an
archive that is already safe.
"""

__version__ = "0.1.0"

# Both upload.py and timetable.py write here. Kept in one place because two
# copies that drifted apart would split the archive in two without any error.
BUCKET = "howlate-raw"
