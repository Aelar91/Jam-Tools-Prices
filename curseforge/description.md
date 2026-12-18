# CurseForge listing: Jam Tools Prices (draft, 2026-12-17)

## Setting it up (Brad)

Not before Jam Tools 0.58.0 is out: older ones can't read these prices.

On authors.curseforge.com:

1. **Create project**: game World of Warcraft, class Addons. A project of its own, beside Jam Tools.
2. Fill in the boxes from this file. Paste the Description section below, with the privacy policy (`privacy.md`) at its end.
3. Visibility: the same as Jam Tools (Unlisted).
4. **Reward points: off** for this project. Blizzard's API terms allow no earning from the data.
5. Source: `https://github.com/Aelar91/Jam-Tools-Prices` may go in as a plain link. No webhook and no automatic packaging:
   GitHub sends the finished file itself.
6. Make an API token (Settings, API tokens).

On github.com/Aelar91/Jam-Tools-Prices, Settings, Secrets and variables, Actions:

7. Secret `CURSEFORGE_TOKEN`: that token.
8. Variable `JAM_TOOLS_SLUG`: the last part of Jam Tools' CurseForge address.
9. Variable `CURSEFORGE_PROJECT_ID`: the new project's number. **This switches uploads on.**
10. Actions, Prices, **Run workflow**: the first upload. After that it is twice a day by itself, about 5am and 5pm UK time.

Then, in the Jam Tools project, add Jam Tools Prices as an **Optional dependency**. Now and then, archive or delete the old files
(README.md, "Keeping nothing over 30 days").

## Name

Jam Tools Prices

## Summary (one line)

A month of Auction House prices for Jam Tools, updated twice a day. EU PvE realms, Horde side.

## Project settings

- Game version: WoW: Forever
- Categories: Auction & Economy (main)
- Licence: All Rights Reserved. (The prices are Blizzard's, so they are not ours to give under the GPL as Jam Tools is.)
- Relations: Jam Tools, **Required dependency**
- Logo: the jam jar, as Jam Tools

## Changelog of a file

The build writes it, and the upload sends it.

## Description

**Jam Tools Prices** gives [Jam Tools](PUT ITS CURSEFORGE LINK HERE) a month of Auction House prices, so you
don't have to scan to see what something is worth.

**It covers one Auction House: EU, PvE, Horde.** On any other realm type, region or side it does nothing.

### What it adds to Jam Tools

- **Charts from day one.** `/jam prices` shows any item's price over 7 days, hour by hour, and over 14 or 30 days, day by day.
- **Prices in tooltips.** The Auction House price and how it compares with the last five days, without a scan of your own.
- **Costs and profits.** What your recipes cost to make and sell for uses the same prices.

When you scan the Auction House yourself and your price is newer, Jam Tools uses yours.

### Good to know

- **It needs Jam Tools.** On its own it shows nothing.
- **Updated twice a day**, at about 5am and 5pm UK time. An add-on can't fetch anything while you play, so the prices are as old as your last update. Jam Tools
  shows their age.
- **The first time, restart the game.** After that, `/reload` or logging in picks up each update.
- **"Lowest" leaves out bait.** The cheapest 5% of an item's stock is passed over, so one or two odd listings don't set its price.
- **Light.** A small list loads when you log in; the month of prices loads only when you open the Prices page.

### Where the prices come from

The prices are from **Blizzard Entertainment's** official API. This add-on is made by players. It is not made, endorsed by or
connected with Blizzard Entertainment. It is free, and always will be.

### Privacy policy

*(paste `privacy.md` here, from "Last changed" on)*
