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

/** Written at the foot of the first screen, pointing down the desk. */
export const more = { text: "there’s more on the desk", href: "#work" };

/*
  Further down the desk: a lined sheet with the jobs, newest first. The title is in the
  marker (letters and spaces only); everything else is in the pen.
*/
export type Job = {
  when: string;
  role: string;
  where: string;
  what: string;
  link?: { text: string; href: string };
};

export const work: { title: string; jobs: Job[] } = {
  title: "Where I have worked",
  jobs: [
    {
      when: "Jun 2026 to now",
      role: "Research Assistant",
      where: "Castorini Group, University of Waterloo",
      what: "I work in Prof. Jimmy Lin’s lab on AI search, the kind that finds documents by what they mean and not just the words in them. I raced three search engines on 11.4 million passages, and one of them gave nearly the same answers with 4.5x less memory.",
    },
    {
      when: "Nov 2026 to now",
      role: "Open Source Contributor",
      where: "Pyrefly, Meta’s Python type checker",
      what: "Three of my pull requests are in so far. It’s all written in Rust.",
      link: {
        text: "See the pull requests",
        href: "https://github.com/pyrefly-org/pyrefly/pulls?q=is%3Apr+author%3AQuaden2307",
      },
    },
    {
      when: "May to Aug 2026",
      role: "Software Engineer (AI) Intern",
      where: "ProCogia",
      what: "I built an AI agent that answers phone calls. It replies 3x faster than the version before it and can take 100 calls at once.",
    },
    {
      when: "Jan to Aug 2026",
      role: "ML Engineer",
      where: "Wat Street, Waterloo’s quantitative finance club",
      what: "My team built a model that forecasts how jumpy 500 stocks are going to be. I wrote the part that feeds one neural network into the next.",
    },
  ],
};

/* Away from work. The title is written on the desk in the marker (letters and spaces only). */
export const life = { title: "Off the clock" };

/** A sticky note. */
export const favourites = {
  title: "Favourites",
  list: [
    { what: "show", pick: "Squid Game" },
    { what: "piece", pick: "Chopin, Op. 10 No. 1" },
    { what: "animal", pick: "cats (obviously)" },
    { what: "sport", pick: "basketball" },
  ],
};

/** An index card with a small keyboard that can be played. */
export const piano = {
  title: "Piano",
  text: "I’m working through all of Chopin’s Etudes. Tap the keys, or hear how my favourite one starts.",
  play: "Play the start of Op. 10 No. 1",
  stop: "Stop",
};

/*
  A round of red light, green light, since Squid Game is the favourite show: roll the
  yarn to the cat, and stop whenever it turns round. The title is in the marker
  (letters and spaces only).
*/
export const game = {
  title: "Red light green light",
  text: "My favourite show is Squid Game, so here is a round of its first game. Hold the button to roll the yarn over to the cat. Let go before it turns around.",
  run: "Hold to roll",
  again: "Play again",
  green: "Green light",
  turning: "It’s turning…",
  red: "Red light",
  ready: "The cat is looking away. Go when you’re ready.",
  caught: "The cat saw you move. Eliminated!",
  /** {time} is replaced with the seconds taken. */
  won: "You made it in {time} seconds.",
  best: "Best: {time} s",
};
