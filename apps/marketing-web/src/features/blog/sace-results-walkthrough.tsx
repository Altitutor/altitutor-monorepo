import { ArrowUpRight, MousePointer2 } from "lucide-react";
import styles from "./blog.module.css";

export function SaceResultsWalkthrough() {
  return (
    <figure className={styles.resultsWalkthrough}>
      <figcaption>Where to click on results day</figcaption>
      <p className={styles.walkthroughCaption}>
        Illustrated guide.{" "}
        <a href="https://www.sace.sa.edu.au/studying/your-sace/what-is-students-online">
          View the SACE Board’s portal screenshot
        </a>
      </p>
      <ol role="list">
        <li>
          <span className={styles.walkthroughNumber} aria-hidden="true">
            1
          </span>
          <div>
            <strong>Open the SACE Board’s end-of-year results page</strong>
            <div className={styles.screen}>
              <p className={styles.screenTitle}>End-of-year results</p>
              <a
                className={styles.screenAction}
                href="https://www.sace.sa.edu.au/studying/results/end-of-year"
              >
                <MousePointer2 size={16} aria-hidden="true" />
                Access Students Online
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
              <p>Look for this button on the results page.</p>
            </div>
          </div>
        </li>
        <li>
          <span className={styles.walkthroughNumber} aria-hidden="true">
            2
          </span>
          <div>
            <strong>Enter your username and password</strong>
            <div className={styles.screen}>
              <p className={styles.screenTitle}>Students Online</p>
              <dl className={styles.screenFields}>
                <div>
                  <dt>Username</dt>
                  <dd>Registration number or verified email</dd>
                </div>
                <div>
                  <dt>Password</dt>
                  <dd>Four-digit PIN or your password</dd>
                </div>
              </dl>
              <a
                className={styles.screenAction}
                href="https://apps.sace.sa.edu.au/students-online/login.do"
              >
                <MousePointer2 size={16} aria-hidden="true" />
                Log in
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            </div>
          </div>
        </li>
        <li>
          <span className={styles.walkthroughNumber} aria-hidden="true">
            3
          </span>
          <div>
            <strong>Choose the results you want to see</strong>
            <div className={styles.screen}>
              <p className={styles.screenTitle}>After you sign in</p>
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
          </div>
        </li>
      </ol>
    </figure>
  );
}
