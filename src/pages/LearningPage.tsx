import { learningLandingSection, treeRootOf, type Section } from "@/content";
import { PageWindows } from "@/window";
import { useLocation } from "react-router-dom";

/** The /learning landing — a clearly marked STUB (docs/LEARNING_PLAN.md
 * §8 Phase 2): the route exists and links the lessons with ordinary
 * inline hyperlinks; the lesson list is generated from the tree walk
 * (src/content/learningTree.ts), never hand-maintained. */
export const LearningPage = () => {
  const { pathname } = useLocation();
  const content: Section = learningLandingSection(treeRootOf(pathname) ?? "");
  return <PageWindows content={content} />;
};
