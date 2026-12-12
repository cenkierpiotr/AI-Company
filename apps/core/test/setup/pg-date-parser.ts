import pg from 'pg';

// DATE (OID 1082) jako string 'YYYY-MM-DD', bez konwersji do Date w strefie lokalnej (przesuniecie o dzien przy TZ != UTC).
pg.types.setTypeParser(1082, (v: string) => v);
