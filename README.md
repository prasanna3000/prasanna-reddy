# prasanna-reddy

Personal website of Prasanna Reddy, live at **[prasannareddy.com](https://prasannareddy.com)**.

The homepage looks like a light macOS desktop: a menu bar, app windows with traffic-light buttons
(About Me, Notes, Preview, Journey, Finder for projects, Terminal for the toolkit, Education, Writing,
Mail, System Settings) and a dock. On screens 900px and wider the windows float and open from the Dock;
on phones (or with Settings › Appearance › Scroll) they stack into one scrolling page. It also links to **The Classroom**, an interactive study site for my M.Tech AIML courses.

Plain HTML, CSS and JavaScript. No build step, no framework, no server. Every page also works
opened straight from disk (double-click `index.html`).

## What's here

| Path | What it is |
|---|---|
| `index.html` | The homepage: one macOS-style window per section |
| `portfolio.css` | All homepage styles, including the wallpaper, windows, dock and phone layout |
| `portfolio.js` | Homepage behaviour: a small window manager (open from the Dock, drag, close, minimise, zoom), the typing Terminal (`help` lists commands), System Settings (wallpaper, accent colour, layout), Finder filters |
| `assets/` | Images: `profile.jpeg` (avatar), `1.jpeg`, `2.jpeg`, `3.jpeg` |
| `classroom/` | The Classroom. See [classroom/README.md](classroom/README.md) |
| `CNAME` | Custom domain for GitHub Pages (`prasannareddy.com`) |


## Edit the homepage

- **Add a project:** copy an `<a class="file">` line in the Finder window. `data-k` sets the Finder filters
  (`work`, `side`, `ml`; space-separated). Put `<i class="tag t-orange"></i>` (project lead) or `t-green` (in development) before the name for a Finder tag dot; the hover text is the `title`.
  Update the project count in the About Me window and the Finder path bar.
- **Add a role:** add a `sb-item` button and a matching `<article class="pane">` in the Journey window.
- **Add a piece of writing:** copy an `<a class="li">` line in the Writing window.
- **Add a window:** copy a `<section class="win">` block; give it an `id`, `data-app` (the menu-bar name)
  and `data-dock`, and add a matching dock icon.
- **Profile picture:** replace `assets/profile.jpeg`.


## Edit The Classroom

Lessons are `.json` files in `classroom/content/`. After adding or editing one, rebuild the bundle so
the page can load it without a server:

```bash
cd classroom
python3 build-content.py
```

Full authoring guide: [classroom/README.md](classroom/README.md).

## Preview locally

Open `index.html` in a browser. No server needed.

Check phone layouts with your browser's device toolbar (Chrome: F12, then Ctrl+Shift+M). The site
has been checked from 360px phones to 1440px desktops.

## Publish

The site is served by **GitHub Pages** from the `master` branch of
[prasanna3000/prasanna-reddy](https://github.com/prasanna3000/prasanna-reddy), root folder.
Pushing to `master` updates the live site within a minute or two:

```bash
git add -A
git commit -m "Describe the change"
git push
```

The custom domain is set by the `CNAME` file and in **Settings → Pages**. DNS is managed at GoDaddy:

- `www`: a `CNAME` record pointing to `prasanna3000.github.io`
- the root domain: GitHub's `A` records, as listed on the Pages settings page

GitHub Pages turns on HTTPS automatically once DNS is set up.
