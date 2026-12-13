import Example from "@/content/blog/authoring-example.mdx";
import SaceResults from "@/content/blog/sace-results-and-atar.mdx";
import { saceAtarArchiveArticles } from "./sace-atar-archive";
import { defineArticles, publishedArticles, type Article } from "./catalogue";

// Explicit trusted imports keep authoring reviewable. Drafts never have public routes.
const catalogue = defineArticles([
  {
    slug: "authoring-example",
    title: "Authoring example",
    description:
      "A private example of the shared article layout and resource component.",
    category: "guide",
    conversionTarget: "trial-session",
    author: "Altitutor",
    authorType: "Organization",
    status: "draft",
    content: Example,
  },
  {
    slug: "sace-results-and-atar",
    title: "How to check your SACE results and ATAR",
    description:
      "Check your 2026 SACE results and ATAR, understand your scaled scores and selection rank, and find SATAC’s official aggregate to ATAR conversion table.",
    category: "guide",
    conversionTarget: "contact-us",
    author: "Altitutor",
    authorType: "Organization",
    status: "published",
    publishedAt: "2026-12-13",
    content: SaceResults,
  },
  ...saceAtarArchiveArticles,
] satisfies Article[]);

export function getArticles() {
  return publishedArticles(catalogue);
}
export function getArticle(slug: string) {
  return getArticles().find((article) => article.slug === slug);
}
