import styles from "./blog.module.css";

export function SaceResultsWalkthrough() {
  return (
    <figure className={styles.resultsWalkthrough}>
      <figcaption>Where to click on results day</figcaption>
      <ol role="list">
        <li>
          <span className={styles.walkthroughNumber}>1</span>
          <div>
            <strong>Open the SACE Board’s results page</strong>
            <p>
              On the{" "}
              <a href="https://www.sace.sa.edu.au/studying/results/end-of-year">
                end-of-year results page
              </a>
              , choose <strong>Access Students Online</strong>.
            </p>
          </div>
        </li>
        <li>
          <span className={styles.walkthroughNumber}>2</span>
          <div>
            <strong>Enter your username and password</strong>
            <p>
              In{" "}
              <a href="https://apps.sace.sa.edu.au/students-online/login.do">
                Students Online
              </a>
              , select <strong>Log in</strong>.
            </p>
          </div>
        </li>
        <li>
          <span className={styles.walkthroughNumber}>3</span>
          <div>
            <strong>Choose the results you want to see</strong>
            <dl className={styles.walkthroughResults}>
              <div>
                <dt>SACE results</dt>
                <dd>Subject grades and Record of Achievement</dd>
              </div>
              <div>
                <dt>SATAC Tertiary Entrance Statement</dt>
                <dd>
                  Scaled scores, university aggregate and ATAR if eligible
                </dd>
              </div>
            </dl>
          </div>
        </li>
      </ol>
    </figure>
  );
}
