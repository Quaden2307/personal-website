/*
  Every word and picture on the page lives in this file.
  Edit it to update the site; the components only lay it out.

  The name is written in GingerInk, whose free version has letters only (no digits
  or punctuation), so keep it to letters and spaces. The bio is in Patrick Hand and
  can use anything.
*/

export type Picture = {
  src: string;
  width: number;
  height: number;
  alt: string;
};

export const site = {
  name: "Caden Sun",
  url: "https://www.cadensun.com",
  description: "Caden Sun, a mathematics student at the University of Waterloo.",
  email: "c262sun@uwaterloo.ca",
  github: "https://github.com/Quaden2307",
  linkedin: "https://www.linkedin.com/in/cadensun",
};

/** In a row under the bio. */
export const contact = [
  { text: site.email, href: `mailto:${site.email}` },
  { text: "GitHub", href: site.github },
  { text: "LinkedIn", href: site.linkedin },
];

export const about: { bio: string[]; portrait: Picture } = {
  bio: [
    "Hi! I’m Caden, a Mathematics student at the University of Waterloo.",
    "I loooooove cats. And food.",
    "In my free time I play basketball and the piano. I’m still trying to learn all of Chopin’s Etudes (my favorite is Op. 10, No. 1).",
  ],
  portrait: {
    src: "/images/caden.jpg",
    width: 1190,
    height: 1603,
    alt: "Caden in silhouette, sitting on a rock at the edge of a lake at sunset, under a pink and orange sky.",
  },
};

/** The cat beside the paper, and the ball of yarn it plays with: drag the yarn and let go to throw it. */
export const cat = {
  /** Written beside the yarn in marker. GingerInk has letters only, so a closing "!" is drawn to match. */
  hint: "Throw me around!",
  yarn: { label: "Throw me around! The cat’s ball of yarn" },
};
