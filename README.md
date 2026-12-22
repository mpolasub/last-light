# Last Light

Augmented reality combat for 2 to 4 phones, in the browser. Your phone is the weapon: point its back camera at another player, put the crosshair on them and fire. Last one standing wins.

## Run it

Needs Node 20 or newer.

```
npm install
npm start
```

On this computer, open http://localhost:3000.

**On phones you need an `https` address**, because phones block the camera on anything else.

- **Online (Render, free):** `render.yaml` has the settings. Push this folder to GitHub, then in Render choose **New > Blueprint** and pick the repository. After that, every push to GitHub updates the game, which ends matches in progress.
  - The free server sleeps after 15 minutes without use, and the next visitor waits about a minute. Pages left idle for 10 minutes disconnect so it can sleep.
  - Rooms live in memory, so the game must stay on one instance.
- **From your computer, briefly:** with the game running, `ssh -p 443 -R0:localhost:3000 free.pinggy.io` prints a temporary public link. It can drop after a few minutes, and it contains your public IP address, so only share it with people you are playing with.

Phones also need internet access: the body-detection model (about 7 MB) is loaded from Google the first time.

## How a match works

1. One player hosts a room and shares the four-letter code or invite link.
2. Everyone taps **Turn on camera**. With 3 or 4 players, each person's shirt also gets scanned by someone else.
3. When everyone is ready, a 10 second countdown starts. Spread out, phone sideways.
4. **Aim** zooms in: hold it, or tap to keep it on. **Fire** shoots.
5. Follow the arrows to glowing supply cases and shoot them for ammo. That works with an empty weapon too.
6. At zero health you are out. The last player left wins, and the host can start another round.

| | |
|---|---|
| Health | 100 |
| Body hit / headshot | 10 / 20 |
| Ammo at start / most you can carry | 15 / 30 |
| Supply case | +10 |

Every number is in `shared/rules.js`.

## How it knows who you hit

Each phone finds people in its own camera picture. With two players, any person you hit counts as your opponent, so keep bystanders out of the area. With three or four, the game compares shirt colours with the lobby scans. **Wear clearly different colours.** The lobby warns you if two players look alike.

Camera pictures never leave the phone. Only a short list of colour numbers is sent.

## Files

- `shared/` rules, hit shape and shirt matching, used by both sides
- `server/` rooms, health, ammo and winning (the server decides all of these)
- `public/` everything the phone runs
- `test/` run with `npm test`
- `DESIGN.md` the visual system

`?cpu` at the end of the address forces slower, more compatible body detection.
