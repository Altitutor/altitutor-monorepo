import type { ReactNode } from "react";
import styles from "./blog.module.css";

function ResultExample({
  title,
  children,
  example,
}: {
  title: string;
  children: ReactNode;
  example: ReactNode;
}) {
  return (
    <section className={styles.resultExample}>
      <div>
        <h3>{title}</h3>
        {children}
      </div>
      <div className={styles.exampleCard}>{example}</div>
    </section>
  );
}

export function SaceResultsExplainer() {
  return (
    <div>
      <ResultExample
        title="Subject grade"
        example={
          <>
            <p className={styles.exampleLabel}>Mia’s English result</p>
            <div className={styles.exampleGrade}>
              <strong>A</strong>
              <span>Final Stage 2 grade</span>
            </div>
          </>
        }
      >
        <p>
          Your final letter grade is the result for one subject. Completed Stage
          2 subjects are graded from A+ to E−. Find the grades and recognised
          learning that contributed to your SACE in your Record of Achievement.{" "}
          <a href="https://www.sace.sa.edu.au/studying/results/end-of-year">
            SACE Board results guide
          </a>
        </p>
      </ResultExample>

      <ResultExample
        title="Scaled score"
        example={
          <>
            <p className={styles.exampleLabel}>Mia’s scaled score in English</p>
            <p className={styles.exampleValue}>
              18.50 <small>out of 20</small>
            </p>
            <meter
              aria-label="Mia’s scaled score in English"
              min={0}
              max={20}
              value={18.5}
            >
              18.50 out of 20
            </meter>
          </>
        }
      >
        <p>
          SATAC uses your assessment results to calculate a scaled score it can
          compare with scores from other subjects. Two students with the same
          letter grade can have different scaled scores. A 20-credit subject is
          scored out of 20, and a 10-credit subject out of 10.{" "}
          <a href="https://www.satac.edu.au/scaling">SATAC scaling guide</a>
        </p>
      </ResultExample>

      <ResultExample
        title="University aggregate"
        example={
          <>
            <p className={styles.exampleLabel}>Mia’s 90 credits</p>
            <dl className={styles.exampleScores}>
              <div>
                <dt>English, Maths Methods and Chemistry · 60 credits</dt>
                <dd>54.00</dd>
              </div>
              <div>
                <dt>Biology · 20 credits</dt>
                <dd>16.30</dd>
              </div>
              <div>
                <dt>Half of Modern History · 10 credits</dt>
                <dd>6.00</dd>
              </div>
            </dl>
            <p className={styles.exampleValue}>
              76.30 <small>out of 90</small>
            </p>
          </>
        }
      >
        <p>
          SATAC adds scaled scores from your best permitted 90 Stage 2 credits.
          The first 60 credits usually come from three 20-credit subjects. The
          final 30 are flexible and can include a 10-credit subject, half the
          score from a 20-credit subject or eligible Recognised Studies. Your
          Tertiary Entrance Statement shows which results count.{" "}
          <a href="https://www.satac.edu.au/assets/files/fact-sheet/Calculating-a-university-aggregate.pdf">
            SATAC aggregate guide
          </a>
        </p>
        <p>
          Mia’s first three scores are{" "}
          <strong>18.50 + 18.00 + 17.50 = 54.00</strong>. Modern History’s full
          score is 12.00. Only 10 of its 20 credits count, so it adds 6.00.
        </p>
      </ResultExample>

      <ResultExample
        title="ATAR"
        example={
          <>
            <p className={styles.exampleLabel}>Mia’s 2026 conversion</p>
            <dl className={styles.exampleRanks}>
              <div>
                <dt>Aggregate</dt>
                <dd>76.30</dd>
              </div>
              <div>
                <dt>ATAR</dt>
                <dd>90.00</dd>
              </div>
            </dl>
            <p>Roughly the top 10% of her age group.</p>
          </>
        }
      >
        <p>
          Your ATAR is a rank. SATAC converts your aggregate into a number that
          describes how you performed compared with others in your age group.
          The highest possible ATAR is 99.95.{" "}
          <a href="https://www.satac.edu.au/atar">SATAC ATAR guide</a>
        </p>
      </ResultExample>

      <ResultExample
        title="Adjustment factors and selection rank"
        example={
          <>
            <p className={styles.exampleLabel}>
              Mia applies for a course that accepts subject adjustments
            </p>
            <dl className={styles.exampleScores}>
              <div>
                <dt>University aggregate</dt>
                <dd>76.30</dd>
              </div>
              <div>
                <dt>English and Mathematical Methods</dt>
                <dd>+4.00</dd>
              </div>
              <div>
                <dt>Adjusted aggregate</dt>
                <dd>80.30</dd>
              </div>
            </dl>
            <dl className={styles.exampleRanks}>
              <div>
                <dt>ATAR</dt>
                <dd>90.00</dd>
              </div>
              <div>
                <dt>Selection rank</dt>
                <dd>93.95</dd>
              </div>
            </dl>
          </>
        }
      >
        <p>
          Adjustment factors are extra points for eligible students. They can
          come from equity circumstances or from completing certain subjects.
          SATAC adds eligible points to your <strong>aggregate</strong> before
          calculating your <strong>selection rank</strong> for a course that
          accepts them. Your official ATAR stays the same.{" "}
          <a href="https://www.satac.edu.au/adjustment-factors">
            SATAC adjustment rules
          </a>
        </p>
        <p>
          Mia achieved C− or better in English and Mathematical Methods, so she
          qualifies for four subject adjustment points. For an eligible course,
          her adjusted aggregate of 80.30 gives a selection rank of 93.95 using
          the 2026 table.{" "}
          <a href="https://www.satac.edu.au/atar">SATAC conversion tables</a>
        </p>
      </ResultExample>
    </div>
  );
}
