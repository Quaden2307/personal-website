import { favourites, life, work } from "@/lib/content";
import Piano from "./Piano";
import RedLight from "./RedLight";
import styles from "./Desk.module.css";

/*
  The rest of the desk, below the first screen: a lined sheet with the jobs, then the
  things from outside work (an index card with a piano, a sticky note of favourites,
  and a card with a game on it).
*/
export default function Desk() {
  return (
    <div className={styles.desk}>
      <section id="work" className={styles.work} aria-labelledby="work-title">
        <span className={styles.tape} aria-hidden="true" />
        <h2 id="work-title" className={styles.title}>
          {work.title}
        </h2>
        <ol className={styles.jobs}>
          {work.jobs.map((job) => (
            <li key={job.role + job.where} className={styles.job}>
              <p className={styles.when}>{job.when}</p>
              <div>
                <h3 className={styles.role}>{job.role}</h3>
                <p className={styles.where}>{job.where}</p>
                <p>
                  {job.what}
                  {job.link && (
                    <>
                      {" "}
                      <a href={job.link.href} target="_blank" rel="noreferrer">
                        {job.link.text}
                      </a>
                    </>
                  )}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className={styles.life} aria-labelledby="life-title">
        <h2 id="life-title" className={styles.deskTitle}>
          {life.title}
        </h2>
        <Piano />
        <aside className={styles.note} aria-labelledby="favourites-title">
          <h3 id="favourites-title" className={styles.noteTitle}>
            {favourites.title}
          </h3>
          <dl className={styles.picks}>
            {favourites.list.map((item) => (
              <div key={item.what}>
                <dt>{item.what}</dt>
                <dd>{item.pick}</dd>
              </div>
            ))}
          </dl>
        </aside>
        <RedLight />
      </section>
    </div>
  );
}
