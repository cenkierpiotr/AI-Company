# Zaufane źródła dokumentacji konektorów

Zasada: najpierw źródło oficjalne (dostawca, ustawodawca, organizacja standaryzująca). Wynik z wyszukiwarki lub modelu AI jest tylko wskazówką i musi być zweryfikowany w źródle z tej listy. W `docs/connectors/<nazwa>.md` zapisuj URL i datę odczytu każdego użytego źródła.

| Obszar | Źródło | Uwagi |
|---|---|---|
| KSeF, e-Faktura | podatki.gov.pl (Krajowy System e-Faktur), repozytorium CIRFMF na GitHubie | schematy FA, specyfikacja API, środowisko testowe MF |
| e-Deklaracje, JPK | podatki.gov.pl (e-Deklaracje, JPK), schematy XSD MF | bramka MF, UPO |
| Biała lista VAT | podatki.gov.pl (API Wykazu podatników VAT) | |
| GUS REGON | api.stat.gov.pl (BIR1) | wymaga klucza użytkownika |
| KRS, CEIDG | prod-openapi.ms.gov.pl (KRS), dane.biznes.gov.pl (CEIDG) | |
| e-Doręczenia | gov.pl/web/e-doreczenia | dokumentacja integracyjna; możliwy wymóg umowy |
| ZUS (KEDU, PUE) | zus.pl (dokumentacja KEDU, schematy) | możliwy wymóg umowy |
| VIES | ec.europa.eu/taxation_customs/vies | |
| Wyciągi bankowe | swift.com (MT940), iso20022.org (CAMT.053, PAIN.001), dokumentacja banków, PolishAPI (polishapi.org), Berlin Group (berlin-group.org) | fixture'y z przykładów specyfikacji |
| Płatności | docs.stripe.com, developers.payu.com, developers.przelewy24.pl | podpisy webhooków z oficjalnych stron |
| Kurierzy | dokumentacja InPost ShipX, DPD, GLS, DHL, UPS (portale deweloperskie) | |
| Sklepy i marketplace | developer.woocommerce.com, devdocs.prestashop-project.org, developer.allegro.pl, shopify.dev | |
| E-podpis | autenti.com (dokumentacja API), ETSI (standardy XAdES) | |
| SMS i komunikatory | smsapi.pl/docs, twilio.com/docs, developers.facebook.com/docs/whatsapp, core.telegram.org/bots/api | |
| Kalendarz | RFC 4791 (CalDAV), developers.google.com/calendar, learn.microsoft.com/graph | |
| Pliki | docs.aws.amazon.com (S3), RFC 4918 (WebDAV), specyfikacja SFTP (IETF draft) | |
| CRM, helpdesk | developers.hubspot.com, developers.pipedrive.com, developer.zendesk.com, developers.freshdesk.com, developer.atlassian.com, learn.microsoft.com (Teams) | |
| Publikacja | developer.wordpress.org/rest-api, developers.facebook.com (Pages API), learn.microsoft.com/linkedin | |
| ERP | dokumentacja Odoo (odoo.com/documentation), dokumentacja Comarch Optima (comarch.pl) | |
| Poczta | RFC 3501 (IMAP), RFC 1939 (POP3), RFC 5322 (format wiadomości), RFC 2045-2049 (MIME) | |
| Uwierzytelnianie | RFC 6749 (OAuth 2.0), RFC 6750, RFC 7636 (PKCE) | |

## Zasady

- Rejestr HTTP: nic nie wysyłamy do realnych usług bez kont testowych i zgody.
- Gemini z `web_search` i podobne narzędzia: tylko do znalezienia źródła, treść weryfikuj w oficjalnej dokumentacji.
- Dokumentacja wymagająca umowy lub NDA: nie kopiuj; zapisz w ADR, że zadanie kończy się dokumentem i generatorem pliku.
