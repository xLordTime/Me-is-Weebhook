# Me is Weebhook

Ein kleiner, eigenständiger Web-Editor für eingehende Discord-Webhooks. Der Webhook-Link bestimmt den jeweiligen Absender; der zusätzliche private Zugangscode schützt die gesamte Installation. Es wird kein Discord-Konto benötigt.

## Funktionen

- Plain: normaler Nachrichtentext
- Embed: Titel, Titel-Link, Beschreibung, Autor, Farbe, Begleittext, Bilder, Thumbnail, Felder, Fußzeile
- Container: echte Discord Components V2 mit sortierbaren Text-, Trenn- und Bildblöcken (ohne interaktive Buttons bzw. Menüs)
- Live-Vorschau, mobile Oberfläche, Versandbestätigung
- Schutz: serverseitige Webhook-Sitzung (8 Stunden, nur RAM), Zugangscode, Origin- und CSRF-Prüfung, sichere Cookies bei HTTPS, begrenzte Anfragen, validierte Payloads, feste Discord-Zieladresse und keine Redirects. Keine Datenbank. Keine Webhook-Links in Dateien, Logs oder localStorage. Keine Benachrichtigungs-Pings durch Erwähnungen. Externe Vorschau-Bilder erst nach Aktivierung.

## Lokal starten

Node.js 22+ (keine npm-Abhängigkeiten):

```bash
ACCESS_KEY="$(openssl rand -hex 32)"
printf 'Zugangscode: %s\n' "$ACCESS_KEY"
export ACCESS_KEY
export PUBLIC_ORIGIN=http://localhost:8788
npm start
```

Browser: http://localhost:8788

Tests: `npm test`

## Hosting

Dockerfile vorhanden. Für öffentliche Nutzung ist ein HTTPS-Reverse-Proxy notwendig. Der Container soll nur auf 127.0.0.1:8788 veröffentlicht werden. Beispiel für eine manuelle Bereitstellung:

```bash
docker build -t me-is-weebhook .
# Die Datei /etc/me-is-weebhook.env mit Rechten 0600 separat anlegen.
# ACCESS_KEY=<zufälliger langer Schlüssel>
# PUBLIC_ORIGIN=https://dein-host.example
docker run -d --name me-is-weebhook --restart unless-stopped \
  --env-file /etc/me-is-weebhook.env \
  -p 127.0.0.1:8788:8788 --read-only --cap-drop ALL \
  --security-opt no-new-privileges me-is-weebhook
```

Reverse Proxy auf HTTP 127.0.0.1:8788, ohne Pfad-Präfix; PUBLIC_ORIGIN muss exakt dem öffentlichen HTTPS-Ursprung entsprechen. Keine HTTP-Body-/Header-Aufzeichnung im Proxy einschalten. Die App besitzt einen gemeinsamen Zugangscode; vertraue ihn nur berechtigten Personen an. Webhooks sollten bei Offenlegung in Discord neu erstellt werden. Nachrichten werden nicht automatisch wiederholt, wenn der Versandstatus unklar ist.

Die separate Installations-/Update-Datei wird außerhalb dieses Repositories bereitgestellt.
