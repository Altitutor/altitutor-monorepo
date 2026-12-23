import Image from "next/image";
import Link from "next/link";
import biologyNotes from "../../../../public/images/marketing/12biol-dna/page-1.jpg";
import chemistryQuestions from "../../../../public/images/content/2021/11/SACE-Chemistry-PQ-1-722x1024.png";
import chemistryExam from "../../../../public/images/marketing/chemistry-exam.png";
import { PRODUCT_LINKS } from "@/lib/site";
import { CourseWalkthrough } from "../components/course-walkthrough";
import { Button, Eyebrow, SectionTitle } from "../components/primitives";
import styles from "../marketing.module.css";
import online from "./online-study.module.css";

const samples = [
  {
    title: "Study notes",
    description: "Review key ideas and see how they fit together.",
    image: biologyNotes,
    alt: "First page of Altitutor’s SACE Biology study notes",
  },
  {
    title: "Practice questions",
    description: "Work through questions grouped by topic as you revise.",
    image: chemistryQuestions,
    alt: "A page of Altitutor SACE Chemistry practice questions",
  },
  {
    title: "Practice tests and exams",
    description: "Put topics together and practise working under time pressure.",
    image: chemistryExam,
    alt: "A sample page from an Altitutor SACE Chemistry practice exam",
  },
];

export function ResourcesPage() {
  return (
    <>
      <section className={`${styles.container} ${styles.hero} ${styles.editorialHero} ${online.intro}`}>
        <Eyebrow>Altitutor Student Online</Eyebrow>
        <h1>SACE &amp; IB study resources.</h1>
        <p className={styles.lede}>
          Revisit what you covered in class and practise at home with resources
          for the subjects you have access to.
        </p>
        <div className={`${styles.actions} ${online.centerActions}`}>
          <Button href={PRODUCT_LINKS.studentLogin}>Student sign in</Button>
          <Button href="#resources" secondary>See resource samples</Button>
        </div>
      </section>
      <section aria-label="Inside Altitutor Student Online" className={`${styles.container} ${online.resourceWalkthrough}`}>
        <CourseWalkthrough product="student" />
      </section>
      <section className={`${styles.container} ${styles.section}`} id="resources">
        <SectionTitle eyebrow="Sample materials">
          See what you can study.
        </SectionTitle>
        <div className={online.samples}>
          {samples.map(({ title, description, image, alt }) => (
            <article className={online.sample} key={title}>
              <div className={online.samplePage}>
                <Image src={image} alt={alt} sizes="(max-width: 640px) 85vw, (max-width: 960px) 45vw, 28vw" />
              </div>
              <div className={online.sampleText}>
                <h3>{title}</h3>
                <p>{description}</p>
                <Link className={online.secondaryLink} href={image.src} aria-label={`Open sample: ${title}`}>
                  Open sample
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className={`${styles.container} ${online.nextStep}`}>
        <h2>New to Altitutor?</h2>
        <p>Ask us what’s available for your subjects or try an in-person lesson in Adelaide.</p>
        <div className={styles.actions}>
          <Button href="/about/contact/">Contact us</Button>
          <Button href={PRODUCT_LINKS.trialBooking} secondary>Book a free trial</Button>
        </div>
      </section>
    </>
  );
}
