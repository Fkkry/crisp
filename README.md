# crisp

A personal PWA that turns 4K iPhone video into files tuned for WhatsApp Status, Instagram Stories and TikTok. All processing happens on the phone; nothing is uploaded anywhere.

## Put it online (GitHub Pages)

1. On github.com, create a new repository named `crisp`. It can be private if you have GitHub Pro; otherwise make it public.
2. Upload every file from this folder, keeping the `fonts`, `icons` and `vendor` folders.
3. Open the repo's **Settings → Pages**. Set Source to **Deploy from a branch**, Branch to `main`, Folder to `/ (root)`, then Save.
4. After a minute or so it's live at `https://<your-username>.github.io/crisp/`. Your other sites aren't affected.

## Install on iPhone

Open that link in **Safari**, tap **Share → Add to Home Screen**, and then always launch it from the home-screen icon.

## Using it

- Pick a video, choose WA Status / IG Story / TikTok, then tap **Optimise & Share** and pick WhatsApp (or Instagram, TikTok, Save Video) from the share sheet.
- The **sliders icon** (top right) sets each preset's resolution, frame rate, codec, bitrate and split length. Changes are saved on the phone.
- Keep the app open while it's exporting; the screen stays awake by itself.

## Updating

Replace the changed files in the repo. To make sure the phone picks up the update, change `crisp-v1` in `sw.js` to `crisp-v2` (and so on).

Video engine: [Mediabunny](https://mediabunny.dev) (MPL-2.0), in `vendor/`.
