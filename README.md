# Smart Energy Management System
Arduino + Node.js + Express + EJS + MongoDB, with user accounts.

## What it does
- Opening the site asks you to sign in or sign up as an **Admin**, a **User**, or a **Stand-in** (see "Accounts" below).
- Accounts are stored in the MongoDB database **`smart_arduino`** (passwords hashed with bcrypt).
- Real readings come from the Arduino over USB serial. They belong to ONE admin (the device owner).
- Every account has its **own private workspace**: its own readings, history, energy/cost, alerts, settings,
  load control and notification recipients. Nobody sees another account's data.
- Sign in again later: your past readings are loaded and the live data continues.
- Pages: Dashboard, Voltage, Current, Power, Load (animated bulbs + alarm), Energy, History (+ CSV).

## Accounts (v4)
| Account | How | What they see |
|---|---|---|
| **Admin** | Sign up / Sign in on the *Admin* tab | Their own dashboard and history. The admin set in `ADMIN_EMAIL` (or, if empty, the first admin who signs up) owns the **real Arduino**. |
| **User** | Sign up / Sign in on the *User* tab | A brand-new dashboard with its own live data (a private simulated feed, labelled "demo", unless `DEMO_FEED=off`). Completely separate from everybody else. |
| **Stand-in** | Sign up on the *Stand-in* tab with *their* email + the **admin's email** | After the admin approves, they see the admin's dashboard (view-only, no Settings / Notifications). Stand-ins then sign in on the *User* tab. |

**Admin is out of town:** the person signs up as a Stand-in and types the admin's email. The admin gets an email
with **Approve / Deny** buttons (works from a phone). On the approval page the admin picks how long the access lasts
(24 h / 7 days / 30 days / until removed) and whether the stand-in may switch Load 1 / Load 2 off. The admin can
also approve, deny, change permissions or **remove access** any time on the **Stand-ins** page.
Opening the email link changes nothing by itself, the decision needs a click, and each link works once for 24 hours.
This needs the SMTP settings in `.env` (same ones as the report e-mails).

**Database `smart_arduino`:** `admins`, `users` (normal users and stand-ins), `accessrequests`, plus the data
collections (`readings`, `energybuckets`, `events`, `settings`, `controllogs`, `subscriptions`, `sessions`).
Every data row carries a `ws` (workspace) id. Old data from the previous `smart_energy` database is not copied.

**Security notes:** set `ADMIN_EMAIL` on a public server, otherwise whoever signs up first as admin owns the Arduino.
Set a long random `SESSION_SECRET`, serve the site over HTTPS (and `BASE_URL=https://...`).

## Run
1. Close the Arduino IDE Serial Monitor (only one program can use the port).
2. Start MongoDB (or put a MongoDB Atlas link in `.env` as MONGO_URI).
3. `npm install`
4. `npm start`
5. Open http://localhost:3000 (phone on same WiFi: http://<laptop-ip>:3000)

## .env
- SERIAL_PORT=auto (or COM5 / /dev/ttyUSB0), BAUD_RATE must match Serial.begin(...)
- SESSION_SECRET: long random text used to sign login cookies
- `npm run ports` lists serial ports

## Serial format expected (Alarm = last line of each block)
Supply Voltage / Load 1&2 Current / Load 1&2 Power (apparent) / Load 1&2 Energy / Load 1&2 Status / Alarm
If it changes, edit only `parseLine()` in `services/serialReader.js`.

## Troubleshooting
- "No Arduino found": check cable/driver, run `npm run ports`.
- "Cannot open COMx": close Arduino IDE Serial Monitor.
- Pages say waiting for data: baud rate or Serial format mismatch.

## Notifications (email, SMS, WhatsApp)
Open **Notifications** in the sidebar. A user connects a recipient and chooses how often to send a report.
Reports start when the recipient is connected and stop when it is removed. Each report covers the readings
since the previous report (the first one covers the time since it was connected).
- Email: summary table (avg/min/max) + CSV of all readings in the period + a "stop" link.
- SMS / WhatsApp: a short text with the latest values and the energy used in the period.
- Optional instant alert when the Arduino reports an alarm or a load trips.

Setup (`.env`):
1. Email (Gmail): turn on 2-Step Verification, create an App password at myaccount.google.com/apppasswords,
   then set SMTP_USER (your Gmail), SMTP_PASS (the 16-character app password), MAIL_FROM.
2. SMS and WhatsApp: create a Twilio account, put TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in `.env`.
   - SMS: set TWILIO_SMS_FROM (a Twilio number). Trial accounts usually send only to verified numbers.
     Sending SMS to India can need extra registration (DLT) depending on the route. Check Twilio's India SMS guidelines.
   - WhatsApp: set TWILIO_WHATSAPP_FROM=whatsapp:+14155238886 (Twilio sandbox). Each phone must first send
     "join <your sandbox code>" to that number. In the sandbox you can only send free-form messages within
     24 hours of the person's last message, and the join expires after 3 days. For always-on WhatsApp reports you
     need your own approved WhatsApp sender and message templates.
3. BASE_URL must be the address people can open (the "stop" link in emails uses it).
Restart the server after changing `.env`.

## Remote OFF (switch the system off from the website)
Needs the updated Arduino sketch `smart_energy_remote_off.ino` (your sketch + a small command reader).
- Owner only: each account controls only its own workspace. Stand-ins can switch only the loads the admin ticked for them. Set `ADMIN_EMAIL` to your admin sign-up email so you own the real Arduino.
- Buttons: "All OFF" in the top bar (every page), and per-load "Turn OFF" / "Allow" on the Load page.
- Commands sent over the USB cable: OFF1, OFF2, OFFALL, ALLOW1, ALLOW2, ALLOWALL.
- Safety rules (in the Arduino code): the website can only switch OFF or release. A load runs only when its
  PHYSICAL switch is ON. A remote OFF lasts until you press Allow, or the physical switch is turned off and on.
- Status shows "REMOTE OFF" (amber). Every action is saved in the "Recent remote actions" list.
- To use it away from home, reach the server through a private tunnel (Tailscale or a Cloudflare Tunnel).
  The laptop must stay on with the Arduino connected by USB.

## Features from the project synopsis
| Synopsis item | Where in the software |
|---|---|
| Voltage, current, power, energy | Dashboard, Voltage / Current / Power / Energy pages |
| Estimated electricity cost | Dashboard (today + month), Energy page, Analytics, email/SMS reports. Price per kWh in Settings |
| Overvoltage, undervoltage, overcurrent, excessive power | Detected in `services/anomaly.js` against limits set in Settings |
| Power spikes, excessive continuous consumption | Same engine (spike % jump, minutes above a per-load limit) |
| Alerts | Dashboard "Active alerts", red counter on Events, instant email/SMS/WhatsApp (Notifications page) |
| Historical data logging | History page (every reading) + Analytics (hourly/daily energy and cost, CSV) |
| Event recording / management events | Events page: all anomalies, trips, load shedding, remote actions (CSV) |
| Priority-based load management | Settings: priorities + total power limit. `services/loadManager.js` switches the lowest-priority load OFF |
| Authorised users control selected loads | Users page (owner ticks which loads each user may control) |
| Web dashboard with Chart.js | All pages |

Notes
- Voltage limits are ignored while the voltage sensor reads below "Ignore voltage below" (default 50 V), so an
  uncalibrated sensor does not create false alerts. Calibrate `VOLTAGE_CALIBRATION` in the Arduino sketch.
- Default power limits suit mains appliances. For small demo loads, lower them in Settings to see alerts/load shedding.
- Load management needs the Arduino sketch with remote commands (`smart_energy_remote_off.ino`).
- Set TIMEZONE in `.env` (default Asia/Kolkata) so "today" and the daily totals match your clock.
