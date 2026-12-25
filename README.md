# Watch Rotation

A small home-network dashboard that suggests which watch to wear today, based on the **weather**, my **calendar** and what I have **worn recently**.

It runs on my own laptop with n8n and nginx in Docker. The suggestions come from a simple points system, not AI, so every pick can be explained.

## What it does

- Suggests the top 3 watches for today, each with a match % and the reasons for and against
- Logs the watch when I press **Wear this**
- Shows when each mechanical watch is expected to stop, based on its power reserve
- Warns me 90 days before a service is due
- Shows a wear calendar, neglected watches and wear statistics
- Shows today's watch at a glance in an iPhone widget (optional)

## How it works

```mermaid
flowchart LR
    B[Browser] -->|port 8088| N[nginx]
    P[iPhone widget] -->|port 8088, read only| N
    N -->|serves| D[Dashboard files]
    N -->|GET /webhook/watch| W[n8n]
    N -->|POST /webhook/wear| W
    W --> S[(Google Sheets)]
    W --> C[Google Calendar]
    W --> O[Open-Meteo]
```

The n8n workflow has two separate chains:

| Chain | Endpoint | Job |
|---|---|---|
| Read | `GET /webhook/watch` | Scores the watches and returns JSON. Never writes anything. |
| Write | `POST /webhook/wear` | Checks the request, then adds one row to the log. |

## How a watch is picked

| Situation | Effect on the score |
|---|---|
| Swimming | Needs 100 m water resistance, a screw-down crown and no leather, otherwise the watch is skipped |
| Formal event | Dress watch +6, others −2 |
| Travel | GMT +6, or a tough watch +2 |
| Sport | Sport, diver or field watch +4, leather −3 |
| Rain (60% chance or more) | No leather +2, 100 m water resistance +1, leather −4 |
| Hot (feels like 34 °C or more) | Microadjust +2, 130 g or lighter +1, leather −2 |
| Rotation | Never worn +10, worn yesterday −100, otherwise up to +10 the longer it has been unworn |

All the point values are in one table at the top of [`pick-watch.js`](n8n/code/pick-watch.js).

## Security choices

- **n8n is not exposed to the network.** It listens on `127.0.0.1` only. nginx passes on just the two webhook paths.
- **The browser is not trusted.** It sends only a watch ID. n8n checks it against the list of available watches and sets the date, time and other values itself.
- **Formula injection is blocked.** Calendar text that starts with `=`, `+`, `-` or `@` is saved as plain text in the sheet.
- **XSS is avoided.** The dashboard displays data with `textContent`, never `innerHTML`.
- **The widget saves only what it shows.** It keeps the last pick on the phone for when I am away from home, but never my calendar events.
- **Private data stays out of this repo.** The workflow here is a cleaned example with no credentials, email address or sheet ID.

**Known limit:** the dashboard has no login and uses plain HTTP, so anyone on the same Wi-Fi can open it. It is meant for a trusted home network, not the internet.

## Project structure

```
watch-rotation/
├── dashboard/        HTML, CSS and JavaScript (no framework)
├── docker/           Docker commands
├── n8n/
│   ├── code/         Code used in the two main n8n Code nodes
│   └── workflows/    Example workflow to import
├── nginx/            Web server and reverse proxy settings
└── scriptable/       iPhone widget
```

## Set it up yourself

You need Docker and a Google account. These commands are for Windows Command Prompt, run from the project folder.

**1. Start the containers**

```
docker network create watch-net

docker run -d --name n8n --network watch-net --restart unless-stopped -p 127.0.0.1:5678:5678 -e GENERIC_TIMEZONE=Asia/Kuala_Lumpur -e TZ=Asia/Kuala_Lumpur -v n8n_data:/home/node/.n8n docker.n8n.io/n8nio/n8n

docker run -d --name watch-nginx --network watch-net --restart unless-stopped -p 8088:80 -v "%cd%\dashboard:/usr/share/nginx/html:ro" -v "%cd%\nginx\default.conf:/etc/nginx/conf.d/default.conf:ro" nginx:stable-alpine
```

**2. Create a Google Sheet with two tabs**

`collection` (one row per watch):

> ID, Brand, Reference, Nickname, Role, Calibre, Movement, Power Reserve (h), Complications, Case Size (mm), Weight (g), Water Resistance (m), Screw-down Crown, Strap Material, Microadjust, Status, Purchase Date, Purchase Price (RM), Last Service Date, Service Interval (yrs), Last Worn, Times Worn, Notes

`log` (filled in by the workflow):

> Date, Watch ID, Picked by n8n (Y/N), Weather, Event, Notes, Worn At

Set a watch's Status to `Available` for watches you own, or `Sample` for test data.

**3. Set up n8n**

1. Open http://localhost:5678 and import `n8n/workflows/watch-rotation.example.json`.
2. Connect your own Google Sheets and Google Calendar credentials.
3. Replace `YOUR_SHEET_ID` in the three Google Sheets nodes, and choose your calendar in the calendar node.
4. Change the latitude and longitude in **Get Weather** if you are not in Kuala Lumpur.
5. Publish the workflow.

**4. Open the dashboard** at http://localhost:8088

To add photos, save them as `dashboard/images/watches/<ID>.jpg` or `.png`. Without one, the dashboard shows a placeholder.

**5. Add the iPhone widget (optional)**

1. Install [Scriptable](https://scriptable.app/) and paste in the code from [`watch-widget.js`](scriptable/watch-widget.js).
2. Replace `YOUR-LAPTOP-IP` with your laptop's address on the home Wi-Fi.
3. Run it once inside the app while on that Wi-Fi. The dashboard opens; close it and the watch photos are downloaded. If you change a photo later, set `REFRESH_PHOTOS` to `true` for one run.
4. Add a Scriptable widget to the home screen, choose the script and set **When Interacting** to **Run Script**. Tapping the widget then opens the dashboard.

Away from home, the widget shows the last saved pick with its time or date.

## Built with

n8n, nginx, Docker, JavaScript, HTML, CSS, Google Sheets, Google Calendar, Scriptable and [Open-Meteo](https://open-meteo.com/).
