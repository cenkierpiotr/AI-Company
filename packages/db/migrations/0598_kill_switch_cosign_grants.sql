-- 0597 dodala kill_switch_cosign, ale app_rw nie ma UPDATE (model 0540): zuzycie kodu potwierdzenia (cztery oczy)
-- konczylo sie "permission denied". Kolumnowy UPDATE wylacznie na polach zuzycia; requested_by/created_at pozostaja niezmienne.
GRANT UPDATE (consumed_by, consumed_at) ON kill_switch_cosign TO app_rw;
