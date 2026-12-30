# One Link for Chrome (pilot)

See one thing to build for the job you're reading, on Greenhouse and Ashby.

## Install it (2 minutes)

1. Unzip `one-link-extension.zip` and keep the folder somewhere you won't delete it.
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder.
5. Open a job on `job-boards.greenhouse.io` or `jobs.ashbyhq.com`. The One Link card is at the bottom right.

To remove it, open `chrome://extensions` and click **Remove**.

## What it does

- Shows how old the post is and its pay, straight from the job site. One Link isn't contacted for this.
- When you click **What should I build for this?**, it asks One Link for a brief. A new one takes 10 to 30 seconds. If someone already asked about that job, it's quick.
- You can make 5 new briefs an hour.

## What it reads and sends

- It runs only on Greenhouse and Ashby job sites.
- It never reads your application, your resume or anything you type.
- Clicking the button sends the job's ID to One Link. Like any website, One Link also sees your network address, which it uses for the hourly limit. One Link counts that a brief was opened, with nothing about you.
- A brief you made stays in that browser tab until you close it.

## Known gaps

- Companies that show Greenhouse or Ashby jobs on their own website aren't covered. Neither is Greenhouse's EU site.
- Many Greenhouse posts give pay only in the text, so the card says to check the post.
- Briefs are written by AI from the public post. Check them before you rely on them.

An independent project. Not affiliated with Greenhouse, Ashby, a16z or speedrun.

## For developers

`jobs.js` works out which job a page is. `card.js` draws the card. There's no build step, no background process and no extra permissions. The server side is `lib/ats.ts` and `/api/job-brief`. Make the zip from the repo root:

```bash
(cd extension && zip -qr ../one-link-extension.zip . -x '.*')
```
