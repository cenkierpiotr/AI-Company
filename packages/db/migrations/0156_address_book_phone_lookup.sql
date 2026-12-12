-- K-01 (w34): odwrotne wyszukiwanie numeru (SMS STOP) po kluczowanym skrocie znormalizowanego numeru, bez skanu kontaktow.
-- Numer nadal tylko w pii_vault; tu wylacznie HMAC-SHA256 (bytea), niewidoczny bez klucza. Stare wiersze (NULL) obsluguje fallback z dopisaniem skrotu.
ALTER TABLE address_book_contacts ADD COLUMN phone_lookup bytea;
CREATE INDEX address_book_contacts_phone_lookup_idx ON address_book_contacts (phone_lookup) WHERE phone_lookup IS NOT NULL AND archived_at IS NULL;
