import Cat from "@/components/Cat";
import Desk from "@/components/Desk";
import { about, contact, more, site } from "@/lib/content";
import styles from "./page.module.css";

/* One sheet of paper on the desk and the cat beside it, then the rest of the desk further down. */
export default function Home() {
  const { portrait } = about;
  return (
    <main>
      <div className={styles.stage} data-stage>
      <article className={styles.paper} data-paper>
        <div className={styles.sheet}>
          <h1 className={styles.name}>{site.name}</h1>
          <img
            className={styles.photo}
            src={portrait.src}
            width={portrait.width}
            height={portrait.height}
            alt={portrait.alt}
          />
          <div className={styles.bio}>
            {about.bio.map((line) => (
              <p key={line}>{line}</p>
            ))}
            <ul className={styles.links}>
              {contact.map((link) => (
                <li key={link.href}>
                  <a href={link.href} {...(link.href.startsWith("http") && { target: "_blank", rel: "noreferrer" })}>
                    {link.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </article>
      <Cat />
      <a className={styles.more} href={more.href}>
        {more.text}
        <svg viewBox="0 0 24 30" aria-hidden="true" focusable="false">
          <path d="M12,3 C13,10 11,18 12,26 M5,19 L12,26.5 L18.5,18.5" />
        </svg>
      </a>
      </div>
      <Desk />
    </main>
  );
}
