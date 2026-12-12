-- OIC-T12: kanaly kontaktu waliduje rejestr kanalow (T08) w warstwie aplikacji, nie stala lista w bazie.
-- Zamieniamy CHECK z lista (email, sms, phone, chat) na CHECK ksztaltu kodu kanalu (jak CHANNEL_CODE w adapter.ts).
-- Ograniczenie address_book_preferred_in_channels (preferred_channel nalezy do channels) zostaje bez zmian.

ALTER TABLE address_book_contacts
  DROP CONSTRAINT IF EXISTS address_book_contacts_channels_check,
  DROP CONSTRAINT IF EXISTS address_book_contacts_preferred_channel_check;

ALTER TABLE address_book_contacts
  ADD CONSTRAINT address_book_channels_code_shape
    CHECK (channels::text ~ '^\{([a-z0-9][a-z0-9_-]{0,63}(,[a-z0-9][a-z0-9_-]{0,63})*)?\}$'),
  ADD CONSTRAINT address_book_preferred_code_shape
    CHECK (preferred_channel IS NULL OR preferred_channel ~ '^[a-z0-9][a-z0-9_-]{0,63}$');
