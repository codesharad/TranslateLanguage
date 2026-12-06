# Always-on backend (HTTPS + wss)

The phones must reach a public host. A laptop on your home Wi-Fi stops working as soon as either side changes network. This stack runs the same Docker services on a small Linux server and puts Caddy in front for a free Let's Encrypt certificate. Signaling and the media socket both stay on `https://YOUR_DOMAIN` (`/v1/signal` and `/v1/media`).

Free web hosts that sleep (Render's free instance) will drop live calls. Use a host that stays up: Render Starter, Railway with an always-on service, or a $4–6/month VPS.

## Cheapest way to run it

The whole stack idles at about 200 MB of memory and needs about 15 GB of disk (the speech image is 1.2 GB), so a 2 GB server is enough for early users. Prices change, so check each provider's page before you buy.

1. **Free:** Oracle Cloud Always Free (Mumbai). Reports say the free Arm server is now 2 CPUs and 12 GB, more than enough. It needs a Visa or Mastercard (RuPay is reported not to work), and Mumbai capacity is often full, so you may have to retry.
2. **Free for a while:** Azure for Students gives $100 of credit with no card, but it needs a student email and asks for a full-time student, so a BITS WILP email may not qualify. A small Central India VM sits next to your Azure Speech resource.
3. **Paid, about $5 to $17 a month:** a small VPS in Mumbai or Bangalore with 2 GB or more (OVHcloud Mumbai, DigitalOcean Bangalore, or an Indian host that takes UPI). Skip plans under 2 GB.

Domain: about ₹100 to ₹800 a year. A free name from DuckDNS also works with Caddy, but a real domain is better for a store listing.

Everything above also needs: Twilio Verify for SMS sign-in, and `ALLOW_DEV_OTP=false`.

## Backups

`./backup.sh` saves a compressed copy of the database into `deploy/backups` and keeps the last 7. Run it daily from cron (`crontab -e`), and copy the folder off the server now and then.

## Plans on the server

Set a person's plan with the admin key (see the main README):

```bash
curl -X POST https://$DOMAIN/v1/admin/plan -H "x-admin-key: $ADMIN_API_KEY"   -H 'content-type: application/json' -d '{"phone":"+91...","plan":"premium","days":30}'
```

## Render (GitHub)

The public service is the Node signaling server. Phones open `wss://translatelanguage.onrender.com/v1/signal` and `wss://translatelanguage.onrender.com/v1/media`. The Python speech service stays on Render's private network. Both bind `process.env.PORT` / `os.environ["PORT"]` and trust `x-forwarded-for` from Render's proxy. `GET /health` is the uptime check.

Do not put API keys in git. Render marks `sync: false` secrets as dashboard-only.

1. Push this repo to GitHub.
2. In the [Render dashboard](https://dashboard.render.com), choose **New** → **Blueprint** and select the repo. Render reads `render.yaml`.
3. When it asks for secrets, paste them into the dashboard fields. They stay on Render, not in the repository:
   - `AZURE_SPEECH_KEY` and `AZURE_TRANSLATOR_KEY` on the orchestrator
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_VERIFY_SERVICE_SID` on the web service
   - `JWT_SECRET` is generated for you
4. Wait until both services are live. Open `https://translatelanguage.onrender.com/health`. It should return `"status":"ok"`. If the name `translatelanguage` is taken, use the hostname Render shows and put that same host in `PUBLIC_BASE_URL`.
5. Build a release APK (`flutter build apk --release`) and install it on each phone. Release builds use `https://translatelanguage.onrender.com` and `wss://` on port 443. For a different Render hostname, add `--dart-define=API_HOST=<host> --dart-define=API_TLS=true`. Debug builds stay on the USB connection to this PC.

If the orchestrator restarts with an out-of-memory error, change its plan to Standard (2 GB). A sleeping free instance cannot keep a call open.

## 1. Server

- Ubuntu 22.04 or 24.04
- Docker Engine and the Docker Compose plugin
- A DNS `A` record for `api.example.com` pointing at the server's public IP
- Ports 80 and 443 open

## 2. Start it

On the server:

```bash
git clone <your-repo> TranslateLanguage
cd TranslateLanguage/deploy
cp .env.example .env
# edit DOMAIN, POSTGRES_PASSWORD, JWT_SECRET
docker compose -f compose.prod.yml --env-file .env up -d --build
curl -fsS https://$DOMAIN/health
```

`/health` should return `"status":"ok"`.

## 3. Point the phones at it

From `mobile/` on your PC, with the phones plugged in:

```bash
flutter build apk --release --dart-define=API_HOST=api.example.com --dart-define=API_TLS=true
adb -s <device> install -r build/app/outputs/flutter-apk/app-release.apk
```

`API_TLS=true` uses `https://` and `wss://` on port 443. No USB reverse and no laptop process are required after this.

Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_VERIFY_SERVICE_SID`. In the Twilio Verify service, use a 6-digit code and a 5-minute expiration.

## What reconnects by itself

The app retries signaling and the media socket with backoff (1s, 2s, 4s, 8s, 16s, then 20s) and sends a ping every 10 seconds. A short signal drop resumes the same call. It cannot survive the server process being asleep or powered off.
