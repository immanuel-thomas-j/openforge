/**
 * Repository match score for the Explore page.
 *
 * Everything runs in the browser. The score comes from fixed rules over the
 * name, tags and difficulty of a project, so the same choices always give the
 * same result and nothing about the user leaves the page.
 */
const OpenForgeMatch = (() => {
    const STORAGE_KEY = "openforge-skills";
    const BEST_MATCH_SCORE = 80;

    // How much each part counts. Parts the user left empty are not counted.
    const WEIGHTS = { languages: 40, frameworks: 20, interests: 25, experience: 15 };

    const EXPERIENCE_LEVELS = ["Beginner", "Intermediate", "Advanced"];
    const DIFFICULTIES = ["easy", "medium", "hard"];

    // Each option lists the project terms (tags or name, in lower case) it stands for.
    const LANGUAGES = {
        "JavaScript": ["javascript", "js", "vanilla js", "node.js", "react", "next.js", "vue", "express"],
        "TypeScript": ["typescript", "ts", "angular"],
        "Python": ["python", "flask", "django", "fastapi"],
        "Java": ["java", "spring"],
        "C++": ["c++", "cpp"],
        "Go": ["go", "golang"],
        "PHP": ["php", "laravel"],
        "Dart": ["dart", "flutter"],
        "Shell": ["shell", "bash", "zsh"],
        "HTML/CSS": ["html/css", "html", "css"],
    };

    const FRAMEWORKS = {
        "React": ["react"],
        "Next.js": ["next.js", "nextjs"],
        "Node.js": ["node.js", "nodejs", "express"],
        "Flask": ["flask"],
        "Django": ["django"],
        "Laravel": ["laravel"],
        "Flutter": ["flutter"],
        "Spring": ["spring", "spring boot"],
    };

    const INTERESTS = {
        "Frontend": ["frontend", "ui", "html/css", "css", "react", "next.js", "vue", "angular", "vanilla js"],
        "Backend": ["backend", "api", "server", "node.js", "express", "flask", "django", "fastapi", "laravel", "spring"],
        "AI/ML": ["ai", "ml", "ai/ml", "machine learning", "deep learning", "data science", "pytorch", "tensorflow"],
        "DevOps": ["devops", "containers", "docker", "kubernetes", "ci/cd", "cloud"],
        "Cybersecurity": ["cybersecurity", "security"],
        "Mobile": ["mobile", "android", "ios", "flutter", "react native"],
        "Developer tools": ["tooling", "editor", "bundler", "cli", "configuration", "git"],
        "Docs & learning": ["education", "markdown", "documentation", "docs", "resources", "awesome-list"],
    };

    const OPTIONS = {
        languages: Object.keys(LANGUAGES),
        frameworks: Object.keys(FRAMEWORKS),
        interests: Object.keys(INTERESTS),
        experience: EXPERIENCE_LEVELS,
    };

    /** Keep only known options, because saved data can be old or edited by hand. */
    function cleanPreferences(value) {
        const source = value && typeof value === "object" ? value : {};
        const pick = (key) => OPTIONS[key].filter((option) => Array.isArray(source[key]) && source[key].includes(option));
        return {
            languages: pick("languages"),
            frameworks: pick("frameworks"),
            interests: pick("interests"),
            experience: EXPERIENCE_LEVELS.includes(source.experience) ? source.experience : "",
        };
    }

    function hasPreferences(preferences) {
        return Boolean(
            preferences.languages.length || preferences.frameworks.length || preferences.interests.length || preferences.experience
        );
    }

    function loadPreferences() {
        try {
            return cleanPreferences(JSON.parse(localStorage.getItem(STORAGE_KEY)));
        } catch (error) {
            // Storage can be blocked, or hold text that is not JSON.
            return cleanPreferences(null);
        }
    }

    /** Returns false when the browser does not allow saving. */
    function savePreferences(preferences) {
        try {
            if (hasPreferences(preferences)) localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
            else localStorage.removeItem(STORAGE_KEY);
            return true;
        } catch (error) {
            return false;
        }
    }

    function projectTerms(project) {
        const tags = Array.isArray(project.tags) ? project.tags : [];
        return new Set([project.name, ...tags].map((term) => String(term || "").trim().toLowerCase()));
    }

    function matchingOptions(selected, table, terms) {
        return selected.filter((option) => table[option].some((term) => terms.has(term)));
    }

    function joinNames(names) {
        if (names.length < 2) return names.join("");
        return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
    }

    /**
     * Score one project from 0 to 100.
     * One match per part is enough for all of its points: a Python project is
     * a full language match for someone who knows both Python and Java.
     * @returns {{score: number, isBest: boolean, reasons: string[]} | null} null without preferences
     */
    function scoreProject(project, preferences) {
        if (!hasPreferences(preferences)) return null;

        const terms = projectTerms(project);
        const languages = matchingOptions(preferences.languages, LANGUAGES, terms);
        const frameworks = matchingOptions(preferences.frameworks, FRAMEWORKS, terms);
        const interests = matchingOptions(preferences.interests, INTERESTS, terms);

        let earned = 0;
        let possible = 0;
        const count = (weight, share) => {
            possible += weight;
            earned += weight * share;
        };

        if (preferences.languages.length) count(WEIGHTS.languages, languages.length ? 1 : 0);
        if (preferences.frameworks.length) count(WEIGHTS.frameworks, frameworks.length ? 1 : 0);
        if (preferences.interests.length) count(WEIGHTS.interests, interests.length ? 1 : 0);

        const reasons = [];
        const skills = [...languages, ...frameworks];
        if (skills.length) reasons.push(`Matches your ${joinNames(skills)} ${skills.length > 1 ? "skills" : "skill"}.`);
        if (interests.length) reasons.push(`Fits your interest in ${joinNames(interests)}.`);

        if (preferences.experience) {
            // Projects without a known difficulty are shown as Medium on the cards.
            const found = DIFFICULTIES.indexOf(String(project.difficulty || "").toLowerCase());
            const difficulty = found === -1 ? 1 : found;
            const distance = Math.abs(EXPERIENCE_LEVELS.indexOf(preferences.experience) - difficulty);
            count(WEIGHTS.experience, 1 - distance / 2);
            if (distance === 0) reasons.push(`Its difficulty suits your ${preferences.experience.toLowerCase()} level.`);
        }

        const score = Math.round((earned / possible) * 100);
        return { score, isBest: score >= BEST_MATCH_SCORE, reasons };
    }

    /**
     * Pair every project with its match.
     * The best matches come first, unless `keepOrder` says the user picked a sort order.
     */
    function rankProjects(projects, preferences, keepOrder = false) {
        const ranked = projects.map((project) => ({ project, match: scoreProject(project, preferences) }));
        if (!keepOrder && hasPreferences(preferences)) ranked.sort((a, b) => b.match.score - a.match.score);
        return ranked;
    }

    return { OPTIONS, cleanPreferences, hasPreferences, loadPreferences, savePreferences, scoreProject, rankProjects };
})();

if (typeof module !== "undefined") module.exports = OpenForgeMatch;
