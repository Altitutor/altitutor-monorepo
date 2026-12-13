import Link from "next/link";
import { articleDate, articlePath, type Article } from "./catalogue";
import { DownloadResources } from "./download-resources";
import styles from "./blog.module.css";

interface ConversionTable {
  year: number;
  resultsDate: string;
  resultsSource: string;
  pdfSource: string;
  pages: number;
  aggregateMaximum: 80 | 90;
  rankAt75: string;
}

const tables: readonly ConversionTable[] = [
  {
    year: 2026,
    resultsDate: "2026-12-14",
    resultsSource:
      "https://www.satac.edu.au/news-items/year-12-applications-for-tertiary-study-in-2027-2",
    pdfSource:
      "https://www.satac.edu.au/assets/files/Statistics/ATAR/SACENTCET_UniversityAggregatetoATAR_2026-1.pdf",
    pages: 17,
    aggregateMaximum: 90,
    rankAt75: "88.50",
  },
  {
    year: 2025,
    resultsDate: "2025-12-15",
    resultsSource:
      "https://www.satac.edu.au/news-items/2025-year-12-results-and-atar",
    pdfSource:
      "https://www.satac.edu.au/assets/files/fact-sheet/sacentcet_universityaggregatetoatar_2025.pdf",
    pages: 17,
    aggregateMaximum: 90,
    rankAt75: "88.45",
  },
  {
    year: 2023,
    resultsDate: "2023-12-18",
    resultsSource:
      "https://annualreport.satac.edu.au/wp-content/uploads/2024/11/SATAC-ANNUAL-REPORT-2024.pdf#page=12",
    pdfSource:
      "https://web.archive.org/web/20240211234850id_/https://satac.edu.au/documents/sace-ntcet_universityaggregatetoatar_2023.pdf",
    pages: 17,
    aggregateMaximum: 90,
    rankAt75: "88.60",
  },
  {
    year: 2022,
    resultsDate: "2022-12-19",
    resultsSource:
      "https://www.sace.sa.edu.au/about/publications/the-standard/term-4-2022",
    pdfSource:
      "https://web.archive.org/web/20230207051553id_/https://www.satac.edu.au/documents/sace-ntcet_universityaggregatetoatar_2022.pdf",
    pages: 17,
    aggregateMaximum: 90,
    rankAt75: "88.90",
  },
  {
    year: 2021,
    resultsDate: "2021-12-13",
    resultsSource:
      "https://www.sace.sa.edu.au/about/publications/the-standard/december-2021",
    pdfSource:
      "https://web.archive.org/web/20220302164636id_/http://satac.edu.au/documents/sace-ntcet_universityaggregatetoatar_2021.pdf",
    pages: 16,
    aggregateMaximum: 90,
    rankAt75: "88.20",
  },
  {
    year: 2020,
    resultsDate: "2020-12-15",
    resultsSource:
      "https://www.sace.sa.edu.au/documents/652891/5757886/15%2BDecember%2B2020%2B-%2BThe%2Bfaces%2Bof%2Bthe%2BSACE%2Bin%2B2020.pdf/c181dace-bade-9786-1704-4b99514cd9d3?version=1.1",
    pdfSource:
      "https://web.archive.org/web/20210226131450id_/https://www.satac.edu.au/documents/aggregate_to_atar_conversion_table_2020.pdf",
    pages: 16,
    aggregateMaximum: 90,
    rankAt75: "88.00",
  },
  {
    year: 2019,
    resultsDate: "2019-12-17",
    resultsSource:
      "https://www.sace.sa.edu.au/documents/652891/3876721/17%2BDecember%2B2019%2B-%2BSACE%2Bcompletion%2Bat%2Bnine%2Byear%2Bhigh%2B%28Ministerial%2Bmedia%2Brelease%29.pdf/0e335a97-77fd-a89c-738e-f4f86147ce99?version=1.1",
    pdfSource:
      "https://web.archive.org/web/20200227094424id_/https://satac.edu.au/documents/aggregate_to_atar_conversion_table_2019.pdf",
    pages: 16,
    aggregateMaximum: 90,
    rankAt75: "87.60",
  },
  {
    year: 2018,
    resultsDate: "2018-12-18",
    resultsSource:
      "https://www.sace.sa.edu.au/documents/652891/c2867684-8476-ed3b-7258-8f9bfe38ef26",
    pdfSource:
      "https://web.archive.org/web/20190227142042id_/http://satac.edu.au/documents/aggregate_to_atar_conversion_table_2018.pdf",
    pages: 17,
    aggregateMaximum: 90,
    rankAt75: "88.30",
  },
  {
    year: 2017,
    resultsDate: "2017-12-19",
    resultsSource:
      "https://www.sace.sa.edu.au/documents/652891/ecf53863-647d-2aad-cb68-eb820ec0a15b",
    pdfSource:
      "https://web.archive.org/web/20180219151928id_/http://www.satac.edu.au:80/documents/2017-sace-ntcet-university-aggregate-to-atar-conversion-table.pdf",
    pages: 17,
    aggregateMaximum: 90,
    rankAt75: "88.35",
  },
  {
    year: 2016,
    resultsDate: "2016-12-20",
    resultsSource:
      "https://www.sace.sa.edu.au/documents/652891/68349224-1ec9-4c28-91e5-befe8070da3c",
    pdfSource:
      "https://web.archive.org/web/20170829000048id_/http://www.satac.edu.au:80/documents/2016_sace-ntcet_uni_agg_atar_conversion_table.pdf",
    pages: 9,
    aggregateMaximum: 90,
    rankAt75: "89.35",
  },
  {
    year: 2015,
    resultsDate: "2015-12-15",
    resultsSource:
      "https://static1.squarespace.com/static/53686b4ae4b0e77173cd2f60/t/56369bfce4b06c8363f203a1/1446419452354/Quick%2Baccess%2Bto%2BSACE%2Bresults%2B-%2BPIN%2BFlyer.pdf",
    pdfSource:
      "https://web.archive.org/web/20180312062805id_/http://satac.edu.au/documents/2015_sace-ntcet_uni_agg_atar_conversion_table.pdf",
    pages: 9,
    aggregateMaximum: 90,
    rankAt75: "89.45",
  },
  {
    year: 2014,
    resultsDate: "2014-12-18",
    resultsSource:
      "https://www.abc.net.au/news/2014-12-18/sace-results-released-today/5974790",
    pdfSource:
      "https://web.archive.org/web/20180312062829id_/http://satac.edu.au/documents/2014_sace-ntcet_uni_agg_atar_conversion_table.pdf",
    pages: 8,
    aggregateMaximum: 80,
    rankAt75: "98.05",
  },
  {
    year: 2013,
    resultsDate: "2013-12-19",
    resultsSource:
      "https://www.sace.sa.edu.au/documents/652891/46ae42e0-b760-409f-8c9b-1e89cbfe6ee9",
    pdfSource:
      "https://web.archive.org/web/20180312062849id_/http://satac.edu.au/documents/2013_sace-ntcet_uni_agg_atar_conversion_table.pdf",
    pages: 8,
    aggregateMaximum: 80,
    rankAt75: "98.20",
  },
  {
    year: 2012,
    resultsDate: "2012-12-19",
    resultsSource:
      "https://www.sace.sa.edu.au/documents/652891/e62f0766-6cdc-4f72-8584-e0a63fe9f8c5#page=31",
    pdfSource:
      "https://web.archive.org/web/20180312062910id_/http://satac.edu.au/documents/2012_sace-ntcet_uni_-agg_atar_conversion_table.pdf",
    pages: 8,
    aggregateMaximum: 80,
    rankAt75: "98.05",
  },
];

const tableSlug = (year: number) => `${year}-sace-aggregate-to-atar-table`;

function ConversionTableContent({ table }: { table: ConversionTable }) {
  const {
    year,
    resultsDate,
    resultsSource,
    pdfSource,
    pages,
    aggregateMaximum,
    rankAt75,
  } = table;

  return (
    <>
      <p>
        <strong>SACE results release date</strong>{" "}
        <a href={resultsSource}>
          <time dateTime={resultsDate}>{articleDate(resultsDate)}</time>
        </a>
      </p>
      <DownloadResources
        resources={[
          {
            title: `Open the ${year} conversion table`,
            publisher: "SATAC",
            href: `/resources/sace-aggregate-to-atar/${year}-sace-aggregate-to-atar.pdf`,
            sourceUrl: pdfSource,
            format: `PDF · ${pages} pages`,
          },
        ]}
      />
      <h2>How to read the {year} table</h2>
      <p>
        Find your university aggregate in the PDF and read the ATAR beside it.
        For example, in {year}, an aggregate of{" "}
        <strong>75.00 out of {aggregateMaximum}</strong> corresponds to an ATAR
        of <strong>{rankAt75}</strong>. SATAC recalculates the conversion each
        year, so use the table for the year your ATAR was issued.
      </p>
      <p>
        To find your aggregate and official ATAR, see{" "}
        <Link href="/blog/sace-results-and-atar/">
          how to check your SACE results and ATAR
        </Link>
        .
      </p>
      <h2 id="conversion-tables-for-other-years">
        Conversion tables for other years
      </h2>
      <ul
        className={styles.archiveYears}
        aria-label="Other conversion table years"
      >
        {tables
          .filter((other) => other.year !== year)
          .map((other) => (
            <li key={other.year}>
              <Link href={articlePath(tableSlug(other.year))}>
                {other.year}
              </Link>
            </li>
          ))}
      </ul>
      <p>The 2024 PDF is currently missing from the archive.</p>
    </>
  );
}

export const saceAtarArchiveArticles = tables.map(
  (table): Article => ({
    slug: tableSlug(table.year),
    title: `${table.year} SACE aggregate to ATAR conversion table`,
    description: `Download SATAC’s full ${table.year} SACE and NTCET conversion table (PDF) and see how a university aggregate out of ${table.aggregateMaximum} mapped to an ATAR.`,
    category: "conversion-table",
    conversionTarget: "contact-us",
    author: "Altitutor",
    authorType: "Organization",
    status: "published",
    publishedAt: "2026-12-14",
    content: () => <ConversionTableContent table={table} />,
  }),
);
