import Cat from "@/components/Cat";
import { about, contact, site } from "@/lib/content";
import styles from "./page.module.css";

/* One sheet of paper on the desk, and the cat beside it. */
export default function Home() {
  const { portrait } = about;
  return (
    <main className={styles.stage} data-stage>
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
    </main>
  );
}
