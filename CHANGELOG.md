# Changelog

## 0.22.1 — 2026-12-27

A link to Day in a chat or a social network says «апартаменты», as Day's own posts do.

**Database:** no migrations. **Deploy:** as 0.22.0: the tag, the images, Deploy (`DEPLOY.md`, section 5). **API changes for the CRM:** none.

### Changed
- The card of a link to the catalogue, a city, a residential complex or an article says «апартаменты» in Russian. The page itself and its line for a search keep «квартиры», the word a guest types (#609)

## 0.22.0 — 2026-12-26

The first guests opened the pages on a phone and found words past their tiles, four maps and a video that led away. The guest pages are put right and get one scale, a booking on the way is not lost, and Day has a colour of its own.

**Database:** no migrations. **Deploy:** as 0.21.0: the tag, the images, Deploy (`DEPLOY.md`, section 5). **API changes for the CRM:** none; `GET /public/guest/{code}`, which it does not call, has a new field, `hold_until`.

### Added
- The booking's page works without a connection: it shows what it last showed, until check-out. The guest's own phone keeps the page for that, the door code and the Wi-Fi too (#604)
- The booking's page says until when an unpaid hold keeps the dates, offers a call when the door does not open, and a way to ask for other dates or to cancel until the guest is in (#604)
- `/host` shows Day's screens, with made-up guests, and answers four questions (#604)
- Day's logo in the cabinet and its sign on the guest pages and in the site's icon (#605)

### Changed
- Day's colour is violet, not blue: the cabinet, the catalogue, the guest's app and the pages of hosts with no colour of their own. The sun, yellow, marks a confirmed booking on a guest's page only. The Mini App keeps Telegram's colours (#605)
- The nights are paid before check-in, said the same in the booking window, on the site, on the pages for search robots and in the notice to the host, in nine languages; it said «при заезде» (#602)
- One scale of spaces, corners and text sizes on every guest page; one window from the bottom, pulled down by a finger; the booking's page goes as the guest does on the day of arrival, in two columns on a laptop (#600, #601)
- The price on the flat's bar is the booking's own from the start, extra guests included; a night's price is the cheapest free night ahead, «от» when others cost more (#603)

### Fixed
- Words stay in their tiles on phones 280 to 390 px wide, in nine languages (#599)
- Three maps, not four: a link the host saved takes the button of its own map. A check-in video plays on the page (#599)
- What a guest typed, the dates and a 30-minute hold live through a reload; «Back» closes the open window, not the page (#603)
- A phone number with +7 takes exactly eleven digits: with one over, the invoice went to somebody else (#603)
- A name that did not save in the guest's app stays typed, with a retry (#604)

## 0.21.0 — 2026-12-26

The first page and Almaty's have words of their own, and a robot that does not name itself can read the guest pages. On 23 December Google read both pages in Russian and kept neither: 97 % of their text was the same.

**Database:** no migrations. **Deploy:** as 0.20.1: the tag, the images, Deploy (`DEPLOY.md`, section 5). The health check of the frontend's container asks for a file now, not a page. **API changes for the CRM:** none; `GET /public/catalog`, which it does not call, has a new field, `notes`.

### Added
- A card of Day's own words on the first page («Как работает Day») and on Almaty's («Квартира посуточно в Алматы: что знать гостю»), in Russian, Kazakh and English. The prices in it come from the catalogue (#595)
- The pages for search robots show the flats' photos with their words, and say that Day is a service of Daiyn Solutions (#595)

### Changed
- On the pages for search robots each part is said once: how to book on the first page, the questions about the flats on a city's and a complex's (#595)
- A reader that is no named robot and sends no `Sec-Fetch-Mode` (Brave Search's robot, a phone older than iOS 16.4) gets a page's text with the app in it; without the API's answer, the app alone (#596)

## 0.20.1 — 2026-12-25

On the phone a longer stay adds to a price set by hand, as in the cabinet since 0.20.0.

**Database:** no migrations. **Deploy:** as 0.20.0: the tag, the images, Deploy (`DEPLOY.md`, section 5). **API changes for the CRM:** none.

### Fixed
- The Mini App's «Продлить» shows and saves the extra for the added time on top of a price set by hand; it added nothing before. Without the tariff's answer such a stay is not extended (#592)
- The Mini App's «Изменить» asks «было → станет» for such a booking when its dates or guests change (#592)

## 0.20.0 — 2026-12-25

A guest extends a stay and leaves in the evening, and the host sells the same night again: the chessboard shows both, and the added nights are no longer free.

**Database:** no migrations. **Deploy:** the server builds nothing any more: push the tag, wait for the workflow «Images», load the images with `scripts/load-images.sh`, then press Deploy (`DEPLOY.md`, section 5). The `VITE_*` variables in Dokploy are no longer read. **API changes for the CRM:** none it has to make; a booking in `checked_out` whose check-out moves later, past the present moment, goes back to `checked_in` (`PATCH /bookings/{id}`), a change of status there was not before.

### Added
- On the chessboard a guest who leaves at 18:00 or later takes half of that day's cell, and one who comes after them the other half; the row keeps its height. The free half offers «Забронировать с 23:00», the hour the guest leaves (#589)

### Changed
- New dates or guests of a booking priced by hand ask «было → станет»: the tariff's difference goes on top of the agreed price. Before, an added night was free without a word. The Mini App still adds nothing, and says so (#589)
- A guest marked as left is checked in again once the stay is made longer (#589)
- The images are built on GitHub and only loaded on the server: a build there ran it out of memory on 25 December, and every site on it was down for 9 minutes (#590)

### Fixed
- A rule of the object the new dates break is shown after the price was chosen too (#589)

## 0.19.1 — 2026-12-25

The codes Day sends to a user's Telegram, for a new password and for the second step of the sign-in, have one limit a day.

**Database:** no migrations; the count lives in Redis, as the codes do. **Deploy:** nothing new. **API changes for the CRM:** none; `POST /auth/login` and `POST /auth/login/verify` can answer 429 «Too many wrong codes» to a user with two-factor sign-in.

### Changed
- Ten wrong codes a day for an account, counted across codes, apart for the two kinds. Past it no code goes out till the day is over, and the chat is told once; a new password starts the count from nought (#586)
- The sign-in page says that the sign-in is closed for a day and leads to «Забыли пароль?» (#586)

## 0.19.0 — 2026-12-25

Each flat has a link of its own for the sticker inside it, an NFC tag or a QR code. A guest taps it, types the last 4 digits of their phone and is on their booking's page.

**Database:** `085_sticker_secret`, one column on `properties`, filled for every flat there is, each with its own value. **Deploy:** nothing new. **API changes for the CRM:** none it has to make; `GET` and `POST /public/stays/{code}/here` take the sticker's secret as `key`. New routes: `GET` and `POST /properties/{id}/sticker-secret`.

### Added
- The property's page has «Ссылка для наклейки»: copy the link, change it. After a change the earlier link opens nothing; the history says that it was changed, not the link (#583)

### Changed
- «Вы живёте здесь?» on a flat's page is shown by the sticker's link only. The secret leaves the address bar as the page opens, and the logs mask it (#583)

## 0.18.2 — 2026-12-24

One request can no longer ask Day for more than it can answer at once: a stay, a report, a platform's calendar and a list of listings have a limit. No booking, closed night or calendar there is comes near them.

**Database:** no migrations. **Deploy:** the file storage restarts with the rest, photos are away for some seconds. Afterwards check that its public address refuses a write (`DEPLOY.md`, section 4). **API changes for the CRM:** none it has to make; a stay longer than 730 nights is answered with 400, whatever `override_rules` says.

### Changed
- A stay covers at most 730 nights: the price, the search, a new booking and a moved one; closed nights keep to the years 2000–2100 (#580)
- A report covers at most five years (#580)
- A platform's calendar with more than 1000 events ahead is not read, and the owner sees that it is too large; a list of listings to import has at most 20 links, and the form says so (#580)
- The public address of the files only gives them out (#580)

## 0.18.1 — 2026-12-24

A guest who pays for the nights on arrival can find the flat: the path to the door no longer waits for the full payment, as the flat's page promised.

**Database:** no migrations. **Deploy:** the backend and the frontend together, as always; a booking page already open shows no path until it is reloaded. **API changes for the CRM:** none in its routes; on the public booking page (`GET /public/guest/{code}`) the path moved from `access.photos` to `path`.

### Changed
- On the guest's booking page «Путь до двери» opens at the same hour as the way in, paid in full or not, for a confirmed stay. The door code, the lock's video, the instructions and the Wi-Fi still wait for the full payment; the hints for the host say so (#577)

## 0.18.0 — 2026-12-23

A guest who looks for a flat in a search engine or asks an AI assistant can find Day: the pages say what is let, by the night and in which city, and answer what guests ask before booking. Day's own pages have addresses in Russian, Kazakh and English; the residential complex Auezov City has a page, and there are two articles for guests.

**Database:** no migrations. **Deploy:** the backend and the frontend together, as always; with the new frontend and the old backend a robot gets a 404 on `/host`, a complex, an article and the pages in Kazakh and English. `en`, `kk` and `guide` can no longer be a company's address (no company has them). **API changes for the CRM:** none in its routes; the public routes get optional fields: `search_title` (`GET /public/stays/{code}`, `GET /public/companies/{slug}`), `answers` (`GET /public/companies/{slug}`, `GET /public/catalog`) and a flat's `deposit` in both lists, `complexes` and `complex` (`GET /public/catalog`, with the new parameters `complex` and `lang`). New public routes: `GET /public/guides`, `GET /public/guides/{slug}`.

### Added
- Auezov City has a page of its own, `/almaty/zhk-auezov-city`: its flats, the way from the station and the airport, parking, what is near; the first page and the city's lead to it. A complex with no flats on sale has no page for a search (#572)
- Two articles for guests: how to rent by the night in Almaty and not get scammed, and how to let yourself in when arriving at night or by train (`/guide/…`) (#573)
- Day's first page, a city's, a complex's and an article's have addresses in Kazakh (`/kk/…`) and English (`/en/…`); the app opens in that language, and a city has its name in it (#574)
- The first page says what Day is (#572)
- The public key by which Bing and Yandex take a list of new pages (#575)
- A company's site and the catalogue answer «Сколько стоит ночь?», «Где находятся квартиры?», the hours, the way in, the deposit and parking, in the guest's language, from the flats on the page; a question the flats answer differently is left to each flat's page (#570)
- The page for hosts `/host` has its text for search engines and AI assistants, and is in the sitemap (#569)
- Any robot that calls itself one gets the page's text instead of the app's empty shell (#569)

### Changed
- The title of a flat's and a company's page says «посуточно» and the city; each city's page has its own description with the count and the lowest price (#569)
- The page a robot reads tells what a guest sees: the deposit, extra guests, parking, what is near, the way in, how to book (#569)
- Day's own icon in the browser's tab (#569)

### Fixed
- A HEAD request to a guest page by a robot answered 405 (#569)

## 0.17.0 — 2026-12-23

A host can run a promo code on New Year: until now a code took nothing off a price set on the calendar.

**Database:** `084_promo_calendar_nights`, one column, off for every code there is. **Deploy:** nothing new. **API changes for the CRM:** none it has to make; a promo code has a new optional field `calendar_nights`.

### Added
- A promo code has the switch «Скидка и на цены из календаря»: with it the discount also cuts the nights the host priced on the calendar, their extra guests included. Off by default, for Day's codes too; a host sees it among the terms before it agrees to a Day code. A booking keeps the switch it was made with (#565)

## 0.16.0 — 2026-12-23

The guest pages are ready for a guest who has never heard of Day: the dates are picked on the way to the booking, the words answer what a guest asks about, and the pages move a little.

**Database:** no migrations. **Deploy:** nothing new. **API changes for the CRM:** none in its routes; the public page of a flat (`GET /public/stays/{code}`) gets two optional fields, `prices.base_guests` and `prices.extra_guest`.

### Added
- On a flat's page «Выбрать даты» opens the calendar in a window, with the sum, and «Продолжить» leads to the booking form; «Изменить даты» in the form keeps what was typed (#560)
- The price says how many guests it is for and what each further one costs a night (#561)
- A paid service shows its description in the booking window (#561)
- A link to the catalogue or a city carries a flat's photo in a messenger (#561)
- The pages load in their own shape instead of «Загружаем…», photos come in softly, cards rise as they are reached, windows slide up on a phone, a tick draws itself after a booking; none of it for a guest who asked for less motion (#562)

### Changed
- When the address, the way in and the code come is said as the booking's page does it: the address after the deposit, the code after full payment (#561)
- House rules stand in one column on a phone, with icons for documents, cancellation and time (#561)

### Fixed
- «Выбрать даты» did nothing one could see on a laptop: it scrolled to a calendar already on the screen (#560)
- Step 3 of the booking in six guest languages still promised the address in WhatsApp (#561)
- In the guests' app a flat opened right after a scroll could show its middle instead of its top (#562)

## 0.15.2 — 2026-12-21

A host that sells by phone adds a paid service to a booking itself: until now only the guest could order one.

**Database:** no migrations. **Deploy:** nothing new. **API changes for the CRM:** two new routes, nothing changed: `GET /guest-orders/services?booking_id=` (`bookings:read`) lists the services a booking may take, `POST /guest-orders` (`bookings:write`) adds them.

### Added
- On the booking's page in the cabinet «Заказы» gets «+ Добавить услугу»: the company's services for this stay, the total for its nights, and the way of paying where the company takes both. The order is confirmed at once, and the booking's history says who added it (#556, #557)
- The guest's refusals apply to the host too: a service past its lead time, all of it taken for a night, one the booking already has, a booking that is closed or came from Airbnb (#556)

## 0.15.1 — 2026-12-21

**Database:** no migrations. **Deploy:** nothing new. **API changes for the CRM:** none.

### Fixed
- In the catalogue opened with a Day code, Back after «Показать все квартиры» returns to the flats with the code instead of leaving the catalogue; the address keeps the code (#553)
- The month arrows of the cabinet's calendars are named for screen readers in Russian and Kazakh, not in English (#553)
- «Одна бронь на номер гостя» among a promo code's terms says «номер» in Kazakh and English too (#553)
- A discount, a seasonal reduction and a refund in the cabinet are written with the minus sign, not a hyphen (#553)
- In Day's admin a code's row ends with an arrow on a phone too (#553)

## 0.15.0 — 2026-12-20

Day gets promo codes of its own. Day's staff make a code, the owner of each host decides whether to take it, and a host that takes part pays its discount. An announcement and the catalogue can carry such a code. The guests' bot tells a guest that an invited friend came.

**Database:** migration 083: `promo_codes.company_id` may be empty (a Day code), a unique name among Day's codes, and the table `promo_code_hosts` (who agreed to a code, when, and when they left). It only adds and loosens: no saved row changes. A downgrade deletes Day's codes and who takes part; bookings keep the code's terms but lose their link to the code, so after a new upgrade a code's uses, its one booking a number and the hosts' counts start from nothing (`DEPLOY.md`).

**Deploy:** nothing new, no variables. A Day code is made only by a member of Day's staff (`python scripts/make_day_staff.py <email>`, with two-factor sign-in on): until production has one, the release changes nothing a host or a guest sees.

**API changes for the CRM:**
- `promo_code` in `POST /bookings` and `POST /bookings/calculate-price` also takes a Day code, at a host whose owner agreed to it; at any other host it is refused as `unknown`, as a code that does not exist (#536)
- `promo_kind` may be `day` (#536)
- A new refusal, `unavailable`, for a Day code only: it ran out, or this guest's number has already booked with it at any host. Which of the two is not told. The price never checks the number, so it may show the discount and the booking still refuse (#536)
- `GET /public/catalog` takes `promo` and answers with `promo`: the Day code and its discount, when the list is the flats where it works (#540)

**Changes for hosts:** a new block «Промокоды Day» on «Брони → Промокоды». A code works at a host only after its owner turns «Участвовать» on for that code; the owner of a company in the catalogue hears of a new code in the staff bot.

### Added
- Day's promo codes are stored with no company. A name is unique among Day's codes and cannot be the name of any host's code or of a guest's personal code; a host cannot take a Day code's name (#535)
- A Day code at a booking: on the site, in a booking made by hand in the cabinet and the Mini App, and through the API, at the hosts that take part. Its uses in all and «одна бронь на номер» are counted across every host; two bookings racing for the last use give one. A cancelled booking and a hold that ran out give the use back (#536)
- Day's admin, «Промокоды Day»: the list, a form to add a code, and a code's page with the hosts that take part: the name, the site's address and a number of bookings, no sums, guests or bookings. A code's terms cannot be changed once it is made; it is switched off and on (#537, #541)
- The host's side: Day's codes on `/promo-codes`, each with its terms, «Скидку оплачиваете вы», the number of the company's own bookings with it and the switch «Участвовать» behind a confirmation. Only the company's owner agrees or leaves: a manager sees the block, and an API key with any permissions is refused. Leaving keeps the bookings already made (#538, #544)
- «Промокод Day ZIMA» wherever a host reads a booking's discount: the web card, the Mini App card, the price line of a booking made by hand, the staff bot's notice (#542)
- An announcement's «Каталог Day» button may carry a Day code; the guest's button opens the catalogue with it (#539, #546)
- The catalogue opened with a Day code lists the flats where it works and names the code and its discount; «Показать все квартиры» shows the rest without dropping the code (#540, #547)
- The staff bot tells the owners of the catalogue's companies of a new Day code: its terms, that it works at their objects only if they agree, and that they then pay the discount (#545)
- The guests' bot tells a guest that an invited friend came and what the discount for friends is now: from the day after the friend's check-out through the seventh day, in the daytime, once for a friend's stay that brought a reward. Never the friend's name, the flat, the dates of the stay or a sum (#543)

### Changed
- A promo code's name that is taken reads «Такой промокод уже есть у вас или у Day…»: a Day code's name is refused too (#544)

### Fixed
- A promo code form that is refused (a taken name, a field filled in wrong) brings that field into view and gives it the focus; the sentence could stay above the visible part of the panel, as if nothing had happened (#548, #551)
- A booking made by hand that is refused for its code shows the price without the code, in the cabinet and in the Mini App, not a discount the booking cannot get (#549)

## 0.14.1 — 2026-12-19

**Database:** no migrations. **Deploy:** nothing new. **API changes for the CRM:** none.

### Added
- A swipe down closes a photo on the whole screen on the flat page, as in a phone's gallery; a sideways swipe still turns the photos and a pinch still zooms (#531)
- A booking's check-in photos open in the page's own viewer, with their captions, instead of a browser tab; a check-in video opens in the phone's player as before (#532)

### Changed
- The pages a guest reads no longer say «хозяин»: they speak for whoever lets the flat — «Написать нам», «Мы подтвердим заказ», «Проверяем квартиру». The host's cabinet and Day's admin keep the word (#529)

### Fixed
- A message of the guests' bot that cannot be prepared no longer stops the queue for every guest: it backs off like a failed send, and a stay with bad data no longer stops the planning of the others (#530)

## 0.14.0 — 2026-12-18

A guest gets an app of their own in Telegram: their bookings at every host, the catalogue, a booking in two taps, a discount for inviting friends. A bot writes about the booking. Day's staff decide which hosts are in the catalogue and write news to the guests who agreed.

**Database:** migrations 076 (guests' accounts, an index on the guests' phones), 077 (a booking's door code), 078 (the bot's messages), 079 (Day's staff, the catalogue's review), 080 (announcements), 081 (invitations and rewards), 082 (the bot's message in Telegram). They only add; one value is written over saved rows: a site already in the catalogue becomes approved. A downgrade drops the accounts, the door codes and who invited whom: take the dump first. What to do before and after a rollback to 0.13.1 is in `DEPLOY.md`.

**Deploy:** new backend variables `GUEST_BOT_TOKEN`, `GUEST_BOT_WEBHOOK_SECRET`, `GUEST_BOT_USERNAME`: a second bot, for guests. Empty, the bot is off and the pages show no link to it. Turn on «Принимать приглашённых» at a host before the token is set: the bot invites friends only where the code works. A member of Day's staff: `python scripts/make_day_staff.py <email>`, with two-factor sign-in on. `CATALOG_AUTO_APPROVE` is for the stand and the tests only.

**API changes for the CRM:**
- A booking may have the source `catalog`: the guest came from Day's catalogue (#508)
- `door_code` on a booking: in the answers about one booking, for a key with `property_secrets:read`; never in the feed or a list. Setting it needs the same permission (#512)
- `promo_code` in `POST /bookings` and `POST /bookings/calculate-price` also takes a guest's personal code, at a host that accepts invited guests; one that does not fit is refused as `unknown`, whatever the reason (#520)
- `promo_kind` beside `promo_code`: `promo`, `friend` or `reward`; with `reward` the code is null (#520, #521)
- `accepts_referrals` in `/settings` (#520); `catalog_review` and `catalog_review_note` of a site, read only (#515)

**Changes for hosts:** the catalogue box on «Сайт» is now a request: Day looks at the host first. Whoever is in the catalogue today stays.

### Added
- The guests' bot: it links a phone number to an account, asks whether to send news, and writes «Бронь подтверждена», «Адрес и вход» once the stay is paid and near, and «Спасибо». Never a code, an address or a phone in the chat; a booking entered after the stay sends nothing. The dialogue is one card that changes, and a booking keeps one message in the chat (#509, #510, #514, #526)
- The guests' app in Telegram, in Russian, Kazakh and English: «Найти», «Брони», «Друзьям», «Профиль» (#511, #513, #517)
- Booking from the app with the name and the number filled in, and the booking page at once; in a browser the page after a booking and `/g/` offer to open Telegram (#519)
- A door code on the booking, typed in the cabinet or the Mini App; the guest reads it on `/g/` once the stay is paid in full, close to arrival. The history says that it changed, not what it is (#512)
- A personal code for every guest: 10 % off a friend's first booking in Day, at most 10 000 ₸, at the hosts that accept invited guests; the host pays (#520)
- 10 % for the guest for each friend who stayed, at most two on a booking and 10 000 ₸ off it, for 365 days, ten a year (#521, #523)
- Day's admin for its staff: «Хозяева», who is in the catalogue (#515, #516), and «Анонсы», a message to every guest who agreed to news, tried on oneself first (#518, #522)
- «Каталог Day» as a booking's source, in the card, the list and the analytics (#508)

### Changed
- The booking window strikes the old price through beside the new one when a code takes something off (#523)
- A code that does not work on a guest page reads «Этот код здесь не действует»: a friend's code is taken by some hosts only (#524)

### Fixed
- After booking, the language button was white on the light page and could hardly be seen (#524)

## 0.13.1 — 2026-12-17

**Database:** no migrations. **Deploy:** nothing new. **API changes for the CRM:** none.

### Fixed
- The «Забронировать» button of the booking window is its full height again: with the services listed the window is taller than a phone's screen, and the button was squeezed to half

## 0.13.0 — 2026-12-17

A host gives guests promo codes and sells paid services: decorating the flat, a projector, a console. A guest names a code or picks a service while booking, and orders services later from the booking page.

**Database:** migrations 073 (promo codes), 074 (a booking's code and its discount), 075 (services among the products, the dates of an order's services). They only add; nothing saved is rewritten. A downgrade drops the codes and deletes the services: take the dump first.

**Deploy:** no new variables.

**API changes for the CRM:**
- `POST /bookings/calculate-price` takes `promo_code` and `guest_phone` and answers `promo_discount`, `promo_refusal`, `promo_min_nights`; a refused code never fails the request (#497)
- `POST /bookings` takes `promo_code`; a code that cannot be taken is 422 `{"code": "promo_refused", "reason": …}` and books nothing (#497)
- `promo_code` and `promo_discount` on a booking and in the feed; the discount is inside `total_price` (#497)
- `POST /bookings/calculate-price` takes `booking_id`: new dates of a booking are priced with the code it was made with, as the save prices them (#500)
- `services` in `POST /public/stays/{code}/book` and `GET /public/stays/{code}/services`: the guest's page only, the CRM calls neither (#498, #503)
- `GET /guest-orders` takes `booking_id`: the orders of one booking
- `?promo=` in the address of a flat's page carries a code to the booking (#499)

**Changes the numbers:** the long-stay discount no longer cuts the extra guests' surcharge of a night priced by hand in the calendar, and it is rounded to a whole tenge: 15 % off 18 990 left 16 141.50 (#497). Cancelling a booking cancels its unpaid orders, the minibar's too (#498).

### Added
- «Промокоды» in the cabinet: a percent or a sum, the last day to book, the nights it is for, from how many nights, how many bookings in all, once per guest; how many bookings each brought (#494, #495, #500)
- A guest types a code in the booking window, or opens a link with it, and sees the price with and without it (#499)
- A code in a booking made by hand, in the cabinet and the Mini App; the booking says what the code took, so the host bills the right sum (#500)
- Paid services: once or by the night, how many the company has, how many hours ahead they are ordered (#498, #502)
- A guest orders services on the booking page before the stay and during it (#501), or while booking (#503)
- The host's message about a new booking names the code and the services (#499, #503)
- A booking's page, in the cabinet and the Mini App, lists what the guest ordered: before, only orders added to the booking's bill were seen there, as one sum

### Fixed
- A request without a body that failed inside is not run a second time (#493)
- After booking on a phone the language button no longer covers the time the dates are held until
- The outside check of the site asks GitHub for minutes off the round ones: on the round ones it was started once in the first seven hours, not six times an hour. GitHub promises no exact time, so it stays a second line

### Tests
- The test database's image comes from a mirror: Docker Hub refused it at times (#496)

## 0.12.1 — 2026-12-16

Day is safer, quicker for a guest and visible to search: secrets stay out of the logs, guest pages load smaller photos and less code, Google, Yandex and AI assistants read the catalogue, and errors reach the owner in Telegram.

**Database:** no migrations. A rollback to 0.12.0 is the previous image alone (`DEPLOY.md`).

**Deploy:** a new backend variable `ALERTS_TELEGRAM_CHAT_ID`, the Telegram chat that gets the errors; empty means no messages. After the deploy run `python scripts/make_photo_copies.py`, then again with `--apply`, for the photos uploaded before; until then they load at full size as before. For outages in Telegram too, add the repository secrets `ALERTS_TELEGRAM_BOT_TOKEN` and `ALERTS_TELEGRAM_CHAT_ID`; without them GitHub e-mails.

**API changes for the CRM:** none in the endpoints it calls. Asked by a key, the assistant tells revenue only with `analytics:read` and plans a cleaning only with `cleaning:write` (#482).

### Added
- Search engines and AI assistants read the catalogue, a city, a company's site and a flat as text, with the price per night; `/robots.txt`, `/sitemap.xml` and `/llms.txt` on the guests' address. Never an address, a phone or a code; personal links and bookings are closed to search (#488)
- An error of the server is written to a Telegram chat: its kind and place, never a guest's data; the same one once in half an hour. Every 10 minutes the site, the cabinet and the catalogue are opened from outside (#487)
- A screen for a page that failed to open, with «Обновить», in all nine languages (#484)
- `DEPLOY.md`: how to roll a release back and how to restore the database (#487)

### Changed
- Guest pages load a photo at the width they show it: a 4 MB photo from a phone comes as about 100–200 KB. Copies carry no place where the photo was taken. Public photos stay in the browser's cache for a year (#486)
- Guest pages no longer load the cabinet's texts: 252 KB of code instead of 346 KB, gzipped (#484)
- The backend's packages are pinned to exact versions, so production installs what was tested (#483)

### Fixed
- A checklist item is deleted only by its own company (#482)
- The logs no longer hold the bot's token, webhook secrets, guests' booking codes, personal links and phones (#482)
- 11 known vulnerabilities in the web packages are closed (#483)
- On Windows and Linux menus and calendars opened 15 px right of their place, and «next month» in «Close dates» could not be pressed (#490)
- «Add» in the payment window no longer jumps when the first night's price arrives (#490)

### Tests
- The guest pages' browser tests run on every pull request (#485), the whole browser suite on a release's one (#489); known vulnerabilities are checked every Monday and when a package list changes (#483); another company's data has tests of its own (#482)

## 0.12.0 — 2026-12-16

Day opens to guests: a common catalogue of flats, new addresses for guests and hosts, guest pages laid out for a tablet and a laptop. The Mini App is redone around quick actions, a booking takes its own price, and the reports count by USALI.

**Database:** migrations 068 (recent WhatsApp chats), 069 (a flat's city), 070 (a site in the catalogue, off for every site), 071 (phone numbers to E.164), 072 (a flat's sales start, empty for every flat). 071 rewrites saved numbers of guests, personal links, agents and team members and cannot be undone by a downgrade: take the dump first.

**Deploy:** guests live on `day.`, the cabinet and the Mini App on `app.`: front-end build arguments `VITE_GUEST_URL` and `VITE_CABINET_URL` (both or neither), backend `PUBLIC_CABINET_URL`. Hosts sign in once more on `app.` (#434). The guests' addresses `/c/<company>` and `/s/<code>` give way to `/<company>` and `/<company>/<code>`; a flat of a company with no site has no page (#425, #426).

**Changes the numbers:** the reports turn the day at 04:00, not at midnight: a stay over that hour is a night, one that does not reach it is by the hour. Income is rooms plus other income (prepayments kept after a cancellation, deposits kept); ADR and RevPAR take the rooms alone. Nights on sale count from the flat's sales start, when it is set. The owner's own spending never lowers the profit; expenses of no flat come off the total as «Общие расходы», whichever flats are chosen (#465–#468).

**API changes for the CRM:**
- `POST /bookings` takes an optional `total_price`, the price agreed with the guest; `calculated_price` stays Day's own (#449)
- Phones are stored and returned as E.164 (`+77472455215`). `guest_phone_e164` in the feed and a guest's `phone_e164` are the digits without «+» for any country, null only when it is no number; before, null for every number not +7 (#454, #470)
- `PUT /recent-chats/{phone}` with the new permission `chats:write`; `GET /recent-chats` with `bookings:read` (#418)
- `deposit_owed` on a booking; `company_name` in `/auth/me` (#400)
- `GET /bookings/availability`: `position` and `deposit` on each flat, and with `include_busy=true` the flats taken then, `busy_until` (#402); `bookings_count` of a guest found by phone (#404)
- `city` and `sales_start_date` of a property (#420, #465); `in_catalog` of a site (#421); `GET /public/catalog` without a sign-in (#422)
- `company.slug` in `GET /public/offers/{code}` and `GET /public/guest/{code}` (#425)
- `/analytics/metrics`: rooms, other income, nights on sale, stays by the night and by the hour, `general_expenses`, `night_conflicts` (#466, #467)
- An expense that names a booking goes to the booking's flat; naming another flat is refused. New category `owner_personal` (#467)
- The blacklist takes a foreign number (#453); a cleaning report's checklist rows carry `title` (#458); a new account needs a password of at least 8 characters (#456)

### Added
- Day's common catalogue: flats of every company whose owner said yes, by city, dates and guests, cheapest first. It is the first page guests see; 17 cities have pages of their own, such as `/almaty` (#420–#424, #436)
- A page for hosts at `/host`: what Day does and how to start (#435)
- Guest pages, the company site and the page for hosts laid out for a tablet and a laptop (#439–#443); the cabinet on a tablet has the side menu, as icons (#444)
- The Mini App's home with quick actions: a new booking, options for a guest, a payment, extending, editing, closing dates, an expense, each a full screen of its own; who arrives, leaves and lives now, with the debt and the deposit on each row (#397, #398, #401, #403, #405–#417)
- The Mini App picks a guest from recent WhatsApp chats, once the CRM reports them (#419)
- A booking's own price on the web: in the edit panel and in the new booking form, with a question that names both prices (#448, #450)
- Today as cards: tonight's occupancy, arrivals and departures, the money, where guests come from, and the next two weeks by day (#445–#447)
- The chessboard's price panel adds a sum to each flat's own price and shows weekdays and weekend, now and after (#430); a season for all properties at once, each its usual price plus a sum (#431)
- A flat's sales start date, the expense category «Личные расходы владельца», and a warning when two bookings hold one night (#465, #467, #468)

### Changed
- Phone numbers read one way everywhere, «+7 747 245 52 15», spaced as they are typed; foreign numbers by their country's rules, in Telegram notices too (#452, #453)
- One blue for everything a guest taps, the cabinet's own; «Показать свободные» opens the calendar when dates are missing (#437)
- Money reports show by-night and by-the-hour stays apart, rooms and other income as two lines, nights sold out of nights on sale (#468)
- Deleting a season, a discount or a checklist template asks first (#457, #458)
- Errors say what to do next; the Mini App's load errors offer «Повторить» (#459, #461)
- A pooled database connection is checked before a request gets it: a Postgres restart no longer fails the first requests after it (#476)

### Fixed
- «Применить тарифы ко всем» saves what is on screen first and goes only to the flats sold by the hour (#428)
- The chessboard drops a flat's hourly price once its hours are off (#427); a row keeps its height after a stay with hours on its arrival day (#429)
- A flat's photos turn by arrows and keys on a computer and one per swipe on a phone (#432)
- Today, the flat page and the payment panel no longer move under a tap while the two-week charts,
  the owner's blocks, the prices and the first night's sum load (#472); the edit panel closes on the flat as saved (#471)
- «Нужна помощь?» is not cut on a narrow phone (#438)
- The page no longer zooms in on an iPhone when a field is tapped; the cabinet is drawn in Onest (#455)
- Windows keep the keyboard, close on Escape and give the focus back, on the guest pages, the cabinet and the Mini App; fields have names and a visible edge (#455–#457, #460)
- The chessboard is one Tab stop walked by arrows; «Начать импорт» says what it waits for (#462)
- The cleaner is not offered photos that were never sent; the owner reads checklist points by name (#458)
- The site, money and settings screens fit a 320 px phone (#459); the Mini App is readable in Telegram's dark theme and clears the iPhone's home bar (#461, #463)

### Tests
- The e2e suite is steady on WebKit, under load, at night and at any hour (#433, #464, #473–#475); a local run starts on a clean test base (#476, #478)

## 0.11.0 — 2026-12-02

The guest pages sell nights only, the company site opens on a photo, a flat says where to park, and the occupancy of «Деньги» counts what a period holds.

**Database:** migration 067 (properties.parking, empty for every flat). Take the dump first.

**Changes the numbers:** occupancy, booked nights and the bookings count of «Деньги» count only what lies inside the period: a stay that only checks out on the first day is not in it, a night booked from one in the morning is one night, a source filter keeps every flat in the occupancy, a flat counts from the day it came into Day or its first stay (#386). Price suggestions of a flat younger than 90 days follow.

**API changes for the CRM:** `POST /bookings` and `PATCH /bookings/{id}` with `check_in`/`check_out` carrying a zone answer 422 instead of 500; `calculate-price` and `availability` unchanged (#387). `GET /public/guest/{code}` adds `address_open`: until something is paid or the host confirms, the flat's address, floor and map are empty (#390). A property has `parking` (#393). `GET /public/stays/{code}` no longer sends `hour`, `tariffs`, `late_from`, `night_to` in `prices` (`hour_deposit` stays, the hourly personal link reads it); `GET /public/companies/{slug}` drops `hour_price` and lists no flat let by the hour alone; `POST /public/stays/{code}/book` takes nights only (#394). `GET /analytics/metrics` with `source` lists every property of the company, zeros for those without bookings from it (#386).

### Added
- The company site opens on a photo with its headline (the site's cover, else the first flat's photo) and a line «3 квартиры · от 20 000 ₸ за ночь» (#392)
- A flat says where to park: in the cabinet, the Mini App, the flat's page and the booking page (#393)

### Changed
- The guest pages sell nights only: no hourly prices, tariffs or hourly booking on the flat's page and the site; hours stay with the host and the CRM's personal links (#394)
- The flat's price card is the night's price, the minimum nights and the deposit (#391, #394)
- Before anything is paid the guest's booking page shows the complex, not the address (#390)

### Fixed
- Occupancy, nights and bookings of «Деньги» count what the period holds (#386)
- A booking time with a zone is a 422, not a 500 (#387)
- The object page says «Выезд не отмечен» for a guest marked in past the check-out, as «Сегодня» does (#388)
- The flat's area reads «40,5 м²», not «40.5 m²» (#389)

## 0.10.0 — 2026-11-25

The new interface: every cabinet screen, the guest pages after the approved mockups, and a full check of the release.

**Database:** migrations 060 (flat order), 061 (company weekend nights), 062 (site headline), 063 (check-in videos), 064 (places nearby), 065 (late check-out), 066 (deposit hold lines). Take the dump first.

**Changes the numbers:** revenue, ADR, RevPAR, commission and profit count a stay night by night inside the period, not by its payments; an hourly stay by its hours. Payments are in «Оплаты» (#373).

**API changes for the CRM:** a property goes on sale only with `max_guests`, and a property on sale cannot clear it (400); «not found» answers 404 instead of 400 on property routes and deposit actions; `POST /cleaning` refuses another company's booking; a guest hold from a flat's page is up to 30 nights; a public booking returns no `guest_code`, for any number: the host sends the guest the link from the booking card (#375); new `GET /public/stays/{code}/quote`; new `POST /properties/map-point` (a 2GIS link's point, nothing saved); `GET /analytics/metrics` adds `summary.by_source` and `summary.expenses_by_category` (existing fields unchanged); new `GET /analytics/payments` (payments by method, what guests owe, deposits on hand); `source` in the analytics routes repeats for several sources (#384); a property's photos carry `kind` (photo or video) and `section` (path, door, howto) (#376); a property has `nearby` (#378), `late_check_out_hour` and `late_check_out_price` (#379); new `POST /properties/{id}/nearby/copy` (#383); a deposit hold takes `deductions` lines, and `POST /bookings/{id}/deposits/{deposit_id}/photos` uploads their photos; a hold without lines works as before (#380).

### Added
- A side menu of seven sections with tabs, a Create button and search in the top bar (#270, #272)
- Today puts what needs attention first and acts in place; panels to extend, take a payment and assign a maid (#274–#276)
- The booking screen on one page, edited block by block, moved to another flat from its dates (#277–#279, #286, #287)
- A new chessboard: the company's own order of objects, what is paid on each booking (#281, #282, #284)
- Hourly stays by start and length (#289); the company picks its weekend nights (#290)
- The object's page: prices, closed dates, photos, calendars, history in words, changed in place (#291–#299)
- A new object in two steps (#301); the objects list as a board for today (#304, #305)
- A new booking starts from the dates and offers free objects with their price (#307, #308)
- The bookings overview and export (#309–#311)
- Agents, blacklist, minibar stock, cleaning, money, settings, team, site and readiness in the new look (#312–#321)
- Guest pages after the approved mockups: the flat's page with a week strip and quick picks, the guest's booking page by stage (check-in, in the flat, departure), the personal offer and the company site (#320, #323–#326)
- The guest's booking page: the way to the door with photos, entrance and flat number once paid, a taxi to the door, the deposit and its return, «free until» for extending (#327, #328)
- The company site: search by dates and guests, «free tonight / from …», photo count, a headline (#329, #331, #332)
- After booking from a public page the guest is told the host will send the link to their booking page (#333, #375)
- The owner sees until when a hold from the site is held (#343)
- A guest sees the price the booking will be made at, extra guests and discounts included (#345)
- Today shows the Telegram notices the bot gave up on (a double sale, a guest's booking), with «Send again» (#355)
- Maestro flows for the guest pages (#342); a check of every screen for stray scrolls, sideways pages and English (#348)
- Ready sums under a booking's money: first night, 50% and the balance for a payment, half or all of a deposit to hold — on the web and in the Mini App (#361)
- The map point fills in from a 2GIS link pasted in the object's address; the map link moved from the basics to the address (#364)
- Money: each number shows its change since the period before, as long (#368); revenue by month with what is already booked ahead (#369); where the money went — revenue less the platforms' cut and each kind of expense — and revenue by source (#370); payments by method, what guests owe for their stays and the deposits on hand (#371)
- Money: revenue and occupancy as lines against the period before (#372); the cards read at a glance, the period's charts under them (#374); several sources at once, ticked like the objects (#384)
- Check-in videos: the way, the door and how the lock works, on the object's card and the guest's page (#376, #377)
- «Рядом»: shops, a park, the airport and how far, on the flat's page and the guest's page (#378); copied to other objects in place of their lists (#383)
- A late check-out an object sells until a set hour, for a price or free, offered while the day is free (#379)
- A deposit's hold line by line — what happened, the sum, up to three photos — and the guest sees each line (#380)

### Changed
- A property goes on sale only with its number of guests: an unknown size was offered to any party; the new booking form says for how many guests nothing is free (#363)
- The owner's screens say «объект», a guest's «квартира» (#297)
- Amounts are written «432 980 ₸» everywhere (#317, #338)
- No browser lists or question boxes left in the cabinet (#339); dates follow the app's language, Kazakh included (#341)
- A guest's «I have left» works without the company's WhatsApp, is kept in the booking's history and tells the host once (#344, #346)
- The flat's page leads with the amenities guests look for and lists short house rules one by one (#349); the guest's page greets by the first name (#350); an offer says «free on your dates» (#351)
- «Email» is «Почта» on Russian screens (#348)
- The Mini App's costs tile says how much of it is the platforms' commission (#357)
- A payment's 50% is half of the booking's whole price, offered only while less than what is owed; the first night's sum reads «Первые сутки» (#365)

### Fixed
- A failed load or save says so instead of an empty screen or a silent close; prices and settings are never saved over values that did not load (#336, #337)
- Guest orders tabs no longer blink (#322)
- A guest hold from a flat's page is up to 30 nights; the photo download checks every redirect; a cleaning cannot name another company's booking (#334)
- «Not found» is 404 (#335)
- A hold that ran out shows no unpaid deposit; a page books no more than 30 nights (#346)
- Pages no longer fail on older Safari and in-app browsers: no lookbehind, no Array.at, a fallback for date ranges (#349, #350); a date range takes the en dash in Safari too (#356)
- Guest text meets WCAG AA contrast; the cabinet's filters have names for screen readers (#352, #353)
- Frontend calls to API routes that do not exist are gone (#347)
- The flat page's «Забронировать» stays on a narrow phone once dates are picked; a big total moves the buttons to a second line (#359)
- The extend panel no longer flickers while it waits; the length is locked during a save (#360)
- A booking's note is on its first screen, under the guest (#362)
- «+ Prices» and «+ Photos» in an object's readiness bring their tab into view, below a phone's top bar (#366)
- An empty minibar is not shown to the guest; a long flat name on a 320 px phone keeps clear of the photos button (#367)
- A stay earns its revenue night by night, an hourly stay by its hours (#373)
- Guest pages no longer tell which numbers a company knows; a personal link opens only for its own number, foreign numbers included (#375)
- The picked nights read as one band in the week strip; «На неделю» opens the months (#381)
- The company site picks its dates in one calendar in the company's colours, not the browser's date field (#382)

## 0.9.1 — 2026-10-31

Fixes from the owner's walk through ten daily tasks: dates, money and raw text on the screen.

**Changes the numbers:** income and profit now include a prepayment kept after a cancellation. ADR, RevPAR, nights and bookings do not. Analytics presets now include today.

### Changed
- A prepayment kept on a cancelled stay counts as income, by flat and by source (#267)
- Checking a guest out in the cabinet puts a cleaning on the flat, unless one is open or the stay already had one (#264)
- Returning a deposit names the amount and asks first, on the web and in the Mini App (#263)

### Fixed
- A booking can no longer be created, extended or moved over a completed stay in the past (#261)
- The mouse wheel no longer changes a number field (#262)
- A wrong password says so instead of reloading the page (#265)
- Missing strings and raw cleaning statuses on the screen; a test now fails on a key that a language lacks (#265)
- Times in records follow the viewer's clock, and analytics presets follow the company's date (#266)

## 0.9.0 — 2026-10-30

Hourly stays sell by fixed tariffs, the minibar is paid before it arrives, and profit comes from the expense journal.

**Changes the numbers:** profit is now revenue minus commission minus the expense journal. The planned costs of a flat are no longer subtracted.

### Added
- Hourly tariffs: 3 hours, 6 hours and the night, a price per flat for weekdays and weekends, applied to all flats at once. A stay between tariffs sells at the next one up; check-out decides: after the late hour the night, past its morning whole days (#234–#237)
- `tariff`, `tariff_reason` and `tariff_check_out` in `calculate-price` and `availability`: which tariff priced a stay, why, and when what was sold ends (#236, #256)
- The guest's flat page lists the tariffs (#237)
- Minibar payment: each company chooses a Kaspi invoice, payment with the booking, or both, and its delivery hours; a guest cancels an order of their own; the host cancels a paid one and returns the money by hand (#238–#241)
- Kaspi as a payment method (#239)
- A guest's name and phone can be corrected, and the edit shows in the history of their bookings (#244, #253)
- A blacklist page for the company's warned numbers (#255)
- A cleaner is told in Telegram when a cleaning is given to them (#243)
- The Mini App's Today shows what a guest owes on each row (#245)
- A guest in the flat opens their booking from an NFC tag or a QR code (#224)
- Microsoft Clarity on the guest pages, personal pages masked (#228, #257)

### Changed
- Guest pages lead with photos, with Onest headings, a share button and round calendar days (#226, #227)
- Screen texts in Russian, Kazakh and English use one vocabulary and say what failed (#229–#233, #251)
- `POST /guest-orders/{id}/deliver` takes an empty body for an order already paid; an unpaid order with an empty body answers 409, it was 422 (#252)

### Fixed
- The Mini App's month counts its last day (#246)
- The booking card writes money in the reader's format and the source as named (#247)
- A flat's card leaves out an unknown number of rooms or beds (#248)

## 0.8.0 — 2026-10-26

The Telegram Mini App becomes the operator's phone app, and the bot keeps to notices and the assistant. A guest gets a page of their own booking with the way in once paid, and orders from the company's minibar; the owner keeps the minibar's stock on the web. Migrations 053–056 run on start; 055 gives every booking its guest link. No environment variable has to change.

### Added
- Mini App: a bottom bar (Today, Bookings, Sell, Flats, Money), the tab kept in the address. Bookings: upcoming, past and cancelled, search by guest, "Unpaid", a flat filter and 14 days of occupancy (#199, #201)
- Mini App: edit a booking's dates, party, price and note; a typed price is confirmed, new dates on a system price ask "recalculate" or "keep" (#200)
- Mini App: a flat's card — fields, photos, the base price and a price for a day, closed dates, off sale and back (#202)
- Mini App: Money — what guests owe, payments, expenses and the month's totals (#203)
- The minibar's stock on the web ("Stock"): products with photos and a restock threshold, purchases written as a "Minibar" expense, write-offs and counts, a "what to buy" list, guests' orders (#206–#208, #217)
- A guest's own page `/g/<code>` in Russian, Kazakh and English: the stay, the address with Yandex, 2GIS and Google, what is left to pay, the check-in instructions, Wi-Fi and the flat's guest facts only once paid in full and from N hours before check-in (24 by the night, 1 by the hour, a company setting) until check-out, the rules, WhatsApp buttons with the message ready, and "I have left", which tells the host and books a cleaning (#209, #210, #219, #220)
- The minibar on the guest's page: a menu with photos, a cart, an order recorded in Day and sent to the host's WhatsApp; hidden for Airbnb bookings. The host accepts, delivers paid or on the guest's tab, and marks a tab paid; the stock goes down on delivery (#211–#214, #216)
- `guest_url` on bookings in the API and the booking feed, for those who may read check-in secrets (#215)

### Changed
- The bot answers no more commands (`/free`, `/today`, `/bookings`): notices, `/start`, `/stop` and the assistant stay; a change the assistant proposes opens the Mini App to confirm (#204)
- A booking's price set by hand is 0 to 9 999 999 999.99 (#200)
- What a guest owes counts minibar orders on the tab, in the Mini App, the web and the guest's page (#213, #216)

## 0.7.0 — 2026-10-25

A company gets its own site for guests: a page with its flats, look and contacts, and a guest books a flat straight from the flat's page. The flat's page gets a new look in the company's color. Migration 052 runs on start. No environment variable has to change.

A company without a site set up sees nothing new: `/c/<address>` answers 404 and the flat's page stays as it was.

### Added
- A company's public site: an address (`/c/<address>`), a title, "about us", a cover and a logo, a color, WhatsApp and Instagram, and its flats with their `/s/` links; the owner sets it on the "Site" screen. API: `GET/PUT /site`, public `GET /public/companies/{slug}` (#190, #191)
- A guest books a flat from its own page (`POST /public/stays/{code}/book`): the dates are held for 30 minutes and the owner hears "Booking from the site" in Telegram. Only for a company with a site; at most 3 unpaid site bookings per flat, one per phone, the shared guest blacklist is checked, 5 tries a minute from one address. The booking's source is `site` (#192)
- A company's site link pasted in a chat shows its name, words and cover (#194)

### Changed
- A flat's page of a company with a site: the company on top, a bar at the foot with the price and "Book", full-screen photos, "Ask in WhatsApp", the company's color (#193)
- The "Ask in WhatsApp" text carries the flat's code `(s/<code>)`, so the CRM knows the flat (#196)
- The weekend markup is labelled in tenge: it was always added to Friday and Saturday nights as an amount, never a percent (#198)

### Fixed
- Bookings from a flat's page are labelled "Site" in lists, filters, the booking form, analytics and the chart, instead of a raw key (#198)
- Plural forms of two new strings (#195)

## 0.6.0 — 2026-10-20

The owner keeps the company's expenses and the agents who bring guests, and writes the rules for guests once for every flat. The CRM gets what its AI needs to sell alone: a deposit moves the booking in the feed, a booking from a personal link says so, the free-dates search names the stay rules a stay would break, a readiness report shows what each flat's card lacks, a personal link can be by the hour and carries the CRM's conversation id to its booking, and a flat's card gives the WhatsApp catalogue product id. Migrations 045–051 run on start. No environment variable has to change.

**Breaking for integrations:** a flat's cleaning buffer is now `buffer_minutes` (was `buffer_hours`); migration 045 turns the stored hours into minutes. The CRM was told before the release.

### Added
- The company's expenses for the owner: a category, an amount, a day, the flat for rent; a wrong one is voided, never deleted (#174, #175)
- Agents who bring guests: a list in the web, "brought by" on a booking, and an agent's commission as an expense naming the agent and the booking; `GET /bookings?agent_id=` (#176, #178–#180)
- A booking made from a personal link has the source `offer` (#171)
- `GET /bookings/availability?include_rule_breaches=true` names the stay rules each free flat would break (#173)
- The company's rules for guests (`/company-facts`), shown on every flat's card as `company_facts`; a rule for staying guests needs the secrets permission, as on a flat (#181)
- A readiness report (`GET /properties/readiness`) and a "Readiness" page: which fields of each flat are filled, never their values (#181, #182)
- `whatsapp_product_id` on a flat, read from its WhatsApp catalogue product link (`wa.me/p/<id>/<phone>`) (#184)
- `external_id` on `POST /offers`: the booking made by the link carries it as its own `external_id`, also in the feed; the guest never sees it (#185)
- A personal link by the hour (`rental_mode=hourly`, `starts_at`, `ends_at`): the page prices the hours, keeps the flat's buffer and notice, and the guest's booking is hourly with the hourly deposit (#186, #187)
- A flat's or a personal link pasted in WhatsApp, Telegram or Instagram shows a preview: the flat's photo, name and price; a personal link's dates, never the guest. Chat robots get Open Graph tags from `/public/preview/{s,o}/{code}`; people get the page as before (#189)
- "Select all" scopes when creating an API key (#188)

### Changed
- The cleaning buffer is set in minutes in 15-minute steps; a new flat's form suggests 30 (#172)
- Check-in instructions of a flat are read and written only with `property_secrets:read`, also in its history (#169)
- A deposit action moves the booking in the CRM's feed (#170)
- Editing a booking's dates asks first when the new dates would change an agreed price: "recalculate" or "keep" (#177)

### Tests
- Deposit sums in the e2e suite are found anywhere in the page text (#167)

## 0.5.0 — 2026-10-19

A guest gets a page of the flat and a personal link to book it, in nine languages. Airbnb and Booking calendars close nights in Day. A flat gets stay rules, closed dates, a price for chosen nights, and a deposit and listing links for hourly stays apart from nightly ones. Migrations 033–044 run on start. No environment variable has to change.

After the deploy, owners who gave Airbnb the old shared Day calendar link replace it with the link from the flat's calendar card; in Booking, export "bookings only". An hourly flat has no deposit for hours until its owner sets one: until then neither the Mini App nor the CRM names an amount for hours.

### Added
- A flat's map link, WhatsApp catalogue product, video, residential complex and floor count (#115)
- Check-in photos (entrance, lock, parking), shown only to roles that hand codes to guests (#116)
- Stay rules of a flat: minimum and maximum nights, a cleaning buffer, the minimum hours before check-in. A booking made in Day keeps them unless the operator confirms the breach — in the web, the Mini App and the assistant (#124–#126, #128)
- Listing links of a flat (`listing_urls`): the CRM finds the flat by the link a guest sends (#127)
- Analytics for a period of your own (#129)
- Closed dates: nights of a flat closed without a booking, on the flat page, the chart and the booking calendar, in iCal and Channex (#130, #131)
- A price for chosen nights, as in the Airbnb calendar (#135, #136)
- Airbnb and Booking calendars close nights in Day, read every 30 minutes; each platform gets its own Day link without its own events; a double booking shows on the chart (#137–#139)
- A guest page of a flat, `/s/<code>`, without sign-in: photos, free nights, the price for the dates (#140, #141)
- A personal link for a guest, `/o/<code>`, with one flat or a choice of several. Booking from it holds the dates for 30 minutes and asks the owner in Telegram to send a Kaspi invoice for the deposit (#142–#145)
- Guest pages in nine languages: Russian, Kazakh, English, Chinese, Turkish, German, Korean, Uzbek, Arabic (right to left) (#141, #146, #147)
- A deposit for hourly stays apart from the nightly one, in the pricing form, the Mini App and the guest page; the CRM reads `pricing.hourly_deposit`, and 0 means not set, never the nightly deposit (#161, #162)
- Links to a flat's hourly listings apart from the nightly ones (`hourly_listing_urls`): the guest's link tells the CRM the flat and the kind of stay (#165)

### Changed
- AI import is hidden from the menu until the ai-service runs (`VITE_AI_IMPORT=on`) and says it is unavailable instead of a connection error (#122)
- A cleaning report needs `cleaning:write` or the cleaner's own task; `cleaning:read` alone files nothing (#158)
- A taken internal name of a flat answers 409 on create, rename and clone, also when two requests race (#160)
- The guest page shows each deposit only for the kind of stay the flat takes, and a personal link no longer books a flat let by the hour only (#161)

### Fixed
- Editing a flat saves cleared fields; the wizard no longer creates a second flat; floor 0 is kept (#117)
- The booking form: date and time pickers are not cut off, time from 09:00 in 30-minute steps, booked nights are shown and refused (#118, #119)
- Russian numbers take the right form: 2 ночи, 5 ночей (#120)
- An hourly flat asks only for the hourly price (#121)
- The Mini App resolves an unclear booking from the "Sell" tab (#123)
- Calendar month arrows work again (#132)
- Hourly bookings of one day no longer overlap on the chart (#133)
- A season or a discount is deleted only through its own flat (#134)
- A cleaner id in a request must belong to the caller's company (#156)
- The flat list filters by tag (#157), and its total follows the status and search filters (#159)
- A platform calendar cut short in download changes no closed nights; it shows as an error until the next read (#163)

### Tests
- The Playwright suites sign in by token, run each test in its own company and follow the current UI (#148–#155); the mobile layout smoke gets the time its 24 pages need (#164)

## 0.4.0 — 2026-10-14

The Telegram Mini App is rebuilt for the operator on the phone, and a cleaner gets their own way in. Money and bookings sent from a phone that lost its answer can no longer be recorded twice: the server settles a lost request by its key. Migrations 031–032 run on start. No environment variable has to change.

### Added
- Mini App booking card: status, times, call and WhatsApp, payments with a method and history, cancel, extend by a night or an hour with the new price, deposit (#100, #102)
- Mini App "Sell": nights or hours for a party, phone first with a blacklist check, the source, a hold (#103)
- Mini App flat card: hours, way in, Wi-Fi by role, prices, facts, amenities, the iCal link (#104)
- A booking notice in Telegram opens the booking in the Mini App; `/today` shows the arrivals (#105)
- A Telegram code for each team member: the chat is linked with that member's rights, not the owner's (#106, #109)
- "My cleanings" in the Mini App for a cleaner: their own tasks by day, start and finish (#110)
- `POST /bookings/idempotency-key/void` and `POST /bookings/{id}/payments/idempotency-key/void`: a request whose answer was lost is settled by its `Idempotency-Key` — the record it made, or the key is closed and a late request gets 409 (#107)
- `unless_open` on `POST /bookings/{id}/deposits`: refused with 409 while another deposit is open (#108)

### Changed
- The Mini App behaves like a Telegram app: Back closes the sheet, swipes do not drop a form, a closed card acts on nothing it read (#101)
- A cleaner's chat gets no booking notices and no assistant (#106)
- A cleaner only starts and finishes their own cleaning; checking it is the manager's; a key without `cleaning:write` changes no status (#111)

### Fixed
- Today's bookings open as full cards; a server error no longer crashes the Mini App (#100)
- A chat moved to another company starts a fresh conversation there instead of carrying the old company's last turns (#99)

## 0.3.0 — 2026-10-12

Security catches up with the market, and an apartment gets the fields Airbnb and Booking ask for: capacity, bathrooms, its own check-in hours, how guests get in, a real amenity catalogue, and a calendar the platforms can read. Migrations 025–030 run on start. No environment variable has to change; `S3_PUBLIC_READ` is no longer read and can go.

### Added
- Change your own password in Settings; other devices are signed out (#87)
- Reset a forgotten password with a code sent to the linked Telegram chat (#88)
- Optional two-factor sign-in with a code from Telegram (#91)
- Maximum guests and bathrooms on an apartment; availability skips a flat too small for the party (#90)
- An apartment's own check-in and check-out hours and how the guest gets in; bookings, availability, Channex and iCal use them (#94)
- Amenity catalogue of 70 items in the groups Airbnb and Booking use; tenants pick from it and can no longer add to the shared list (#95)
- iCal link per apartment for Airbnb and Booking: taken nights only, no guest data (#92)
- A booking from a channel that landed on nights already taken is flagged in the chart, the agenda, the booking card, the Mini App, `GET /bookings/today` and the CRM feed (#93)

### Changed
- Sign-out, a role change and a new password end every session of that user (#86)
- Booking files (passports, contracts) are private and served to signed-in users only; only listing photos open by link (#83)
- The Wi-Fi password and guest-only facts are shown only to roles that hand them to guests; the audit log keeps `***` instead of the password (#84)

### Fixed
- Security headers on every page and API response, `nginx -t` in the build (#81)
- Password guessing is braked per account and per real client address behind the proxy (#82)
- Webhook secrets are compared in constant time (#85)
- Property photos upload from the web; HEIC is refused with a clear message (#89)
- `/openapi.json` reports the real version

## 0.2.0 — 2026-10-11

Day becomes the system of record for the CRM (aidyn_crm): an integration can read every booking change, create a booking that a retry cannot double, hold dates and record a payment. Migrations 018–024 run on start.

### Added
- Booking change feed for integrations: `GET /bookings/feed` with a stable cursor, cancelled bookings included (#70)
- Booking creation for the CRM: `Idempotency-Key`, `external_id`, `source=crm`, always pending (#72)
- Hold with an expiry: `expires_at` on a pending booking; a job cancels expired holds every minute (#73)
- Guest by phone however the number was written (8…, +7…, spaces) (#74)
- Company time zone setting; the feed gives `time_zone` (#75)
- Payments through the API with an idempotency key; a completed payment confirms a pending booking (#76)
- Apartment facts: a knowledge base per apartment, public or guest-only (#77)
- Photos with captions in the availability answer (#78)

### Changed
- An overlapping booking is refused by the database (409); existing overlaps are flagged `overbooking`, nothing is deleted (#71)
- A payment of any amount now moves a pending booking to confirmed, in the web form and in the Telegram assistant (#76)

### Fixed
- Permission and tenant checks: the price of another company's apartment, prices and deposits through a read-only key, files of another booking; the rate limit counts per caller (#69)
- The root opens today's bookings; the bed field says what counts as a bed (#79)
- Release review: the hold sweep never cancels a booking that already has a completed payment; a payment moves its booking up the feed so the CRM sees the new paid amount; rolling migration 019 back turns `crm` bookings into `other` so the older code can still read them
- Two payments recorded at once for one pending booking both land and confirm it once; the Mini App counts only money that arrived, so a pending payment no longer hides the debt

## 0.1.0 — 2026-09-07

First tagged release. Everything on `main` before this went to production without a version.

### Added
- Lead exchange: read a colleague's group message into a lead, answer with our own free flats, keep the leads we read (#59, #62, #65)
- Guest blacklist from colleagues' warnings (#65)
- Price suggestions for tonight with a floor under them (#61, #63)
- Night economics in analytics: what the flat actually costs, not just the commission (#64)
- Assistant can run speech and reasoning on different models (#55)
- Bot registers its webhook and Mini App menu button on every boot (#54, #56)

### Fixed
- Assistant no longer refuses voice notes after seeing the command help (#58)
- Mini App language follows Telegram, not the phone's English (#57)

### Docs
- GitFlow adopted, contributing rules written down (#53)
- Stale plans removed, CLAUDE.md matches the repo (#66)
