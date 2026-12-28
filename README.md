# Caden Sun — Personal Site

https://cadensun.com

One page: a sheet of paper on a sand desk with Caden's name, a photo and a short bio. On the right a ragdoll cat lies batting at a ball of yarn that hangs from the top of the screen. Press and hold the yarn, drag it and let go to throw it: the cat watches it, pounces after it along the foot of the screen and swipes at it, and then the thread reels it back up. From the keyboard, Enter on the yarn tosses it.

## Editing the content

Every word and picture lives in `lib/content.ts`. Change the text there and the page follows.

- The name is written in GingerInk, whose free version has letters only (no digits or punctuation). Keep it to letters and spaces; the bio is in Patrick Hand and can use anything.
- The photo is `public/images/caden.jpg`. If you swap it, update its `width`, `height` and `alt`.
- The cat is drawn in `components/Cat.tsx`, and `lib/yarn.ts` throws the yarn and moves the cat. The cat shows only where the right of the paper has room for it, so not on phones or narrow windows.

## Running it

```
npm install
npm run dev      # http://localhost:3000
npm run build    # production build, as Vercel runs it
```

## How it is built

- Next.js app router, React, TypeScript, CSS modules. Colour tokens are in `app/globals.css`; the page and its layout are `app/page.tsx` and `app/page.module.css`.
- Fonts: Patrick Hand (SIL Open Font License) comes from Google Fonts through `next/font`. GingerInk (by yebhutype) is downloaded into `public/fonts/` by `scripts/fetch-fonts.mjs` before every `npm run dev` and `npm run build` (Vercel runs it too). Its licence does not allow redistributing the font file through a public repository, so `public/fonts/` is gitignored.
- GingerInk's free version is licensed for personal, non-commercial use. A commercial licence is sold at https://yebhutype.gumroad.com/l/GingerInk.
