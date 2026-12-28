import styles from "./Cat.module.css";

/*
  Pieces of the cat's drawing that are used in more than one place: its face and its ball
  of yarn (the cat beside the paper, and the game further down the desk).
*/

/* The face, a brown mask with the white inverted V. Lying down, its eyes follow the ball. */
export function Face({ follow }: { follow?: boolean }) {
  return (
    <>
      <path className={styles.ear} d="M7,52 C6,42 7,32 11,25 C12,23 14,23 16,24 C22,29 26,34 29,38 Z" />
      <path className={styles.ear} d="M31,38 C34,34 38,29 44,24 C46,23 48,23 49,25 C53,32 54,42 53,52 Z" />
      <path className={styles.earIn} d="M11,42 C11,36 12,31 14,28 C18,31 21,34 23,37 Z" />
      <path className={styles.earIn} d="M37,37 C39,34 42,31 46,28 C48,31 49,36 49,42 Z" />
      <ellipse className={styles.fur} cx="30" cy="56" rx="25" ry="21" />
      <path
        className={styles.mask}
        d="M5.72,61 A25,21 0 1 1 54.28,61 C50,63.5 44,64.5 37,63 L30,44 L23,63 C16,64.5 10,63.5 5.72,61 Z"
      />
      <g className={follow ? styles.eyes : undefined} data-eyes={follow ? "" : undefined}>
        <ellipse className={styles.eye} cx="19.5" cy="54" rx="4.6" ry="4.4" />
        <ellipse className={styles.eye} cx="40.5" cy="54" rx="4.6" ry="4.4" />
        <circle className={styles.pupil} cx="19.9" cy="52.6" r="2.4" />
        <circle className={styles.pupil} cx="40.9" cy="52.6" r="2.4" />
        <circle className={styles.glint} cx="18.4" cy="51.6" r="0.9" />
        <circle className={styles.glint} cx="39.4" cy="51.6" r="0.9" />
      </g>
      <path className={styles.nose} d="M26.8,60.4 Q30,59.6 33.2,60.4 Q31.4,63.4 30,63.8 Q28.6,63.4 26.8,60.4 Z" />
      <path
        className={styles.whiskers}
        d="M30,63.8 V65.6 M30,65.6 Q28,67.6 25.8,66.4 M30,65.6 Q32,67.6 34.2,66.4 M20,63.5 L4,60.5 M20,65.5 L3,66 M20,67.5 L5.5,71.5 M40,63.5 L56,60.5 M40,65.5 L57,66 M40,67.5 L54.5,71.5"
      />
    </>
  );
}

/* The ball of yarn: a rose ball wound with darker strands. */
export function Ball({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <circle className={styles.ballFill} cx="16" cy="16" r="16" />
      <path
        className={styles.strand}
        d="M9,3.2 C14,10 14,22 9,28.8 M5,6.4 C8.5,12 8.5,20 5,25.6 M15,1.2 C22,6 27,12 30.6,20.4 M13.4,7 C20,10.4 25,16.6 27.4,25.8 M12.4,13.6 C18,16.6 21.6,22 22.6,30"
      />
    </svg>
  );
}
