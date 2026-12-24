// Allow overriding the API URL from the page (useful when frontend is hosted separately)
const API_URL = window.OPENFORGE_API_URL || "https://openforge-48r0.onrender.com/api";

// Global State for Issue Pagination
let allIssues = [];
let currentIssuePage = 1;
const ISSUES_PER_PAGE = 12;

// Delay before showing a cold-start hint while the free-tier backend wakes up
const COLD_START_DELAY_MS = 4000;

// Global State for Autocomplete (client-side only, reuses existing /projects data)
let heroSearchIndex = null;
let projectSearchIndex = null;

// Global State for the match score on the explore page (see match.js)
let shownProjects = null;
let skillPreferences = null;

document.addEventListener("DOMContentLoaded", () => {
    setupNavigation();
    setupSkillsPanel();
    setupProjectPage();
    setupProjectDetailsPage();
    setupIssuePage();
    setupAddProjectForm();
    setupHeroSearch();
    setupThemeToggle();
    // initialize custom dropdowns globally for pages with selects marked `filter-control`
    if (typeof setupCustomDropdowns === 'function') setupCustomDropdowns();
});

function setupThemeToggle() {
    const themeToggle = document.getElementById("theme-toggle");
    if (!themeToggle) return;
    
    const updateIcons = (theme) => {
        const sunIcon = themeToggle.querySelector(".sun-icon");
        const moonIcon = themeToggle.querySelector(".moon-icon");
        if (sunIcon && moonIcon) {
            if (theme === "dark") {
                sunIcon.style.display = "block";
                moonIcon.style.display = "none";
            } else {
                sunIcon.style.display = "none";
                moonIcon.style.display = "block";
            }
        }
    };

    const currentTheme = localStorage.getItem("theme") || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    updateIcons(currentTheme);

    themeToggle.addEventListener("click", () => {
        const isDark = document.documentElement.getAttribute("data-theme") === "dark";
        if (isDark) {
            document.documentElement.removeAttribute("data-theme");
            localStorage.setItem("theme", "light");
            updateIcons("light");
        } else {
            document.documentElement.setAttribute("data-theme", "dark");
            localStorage.setItem("theme", "dark");
            updateIcons("dark");
        }
    });
}

function setupNavigation() {
    const nav = document.querySelector(".site-nav");
    const toggle = document.querySelector(".nav-toggle");
    const links = document.querySelector(".nav-links");

    if (!nav || !toggle || !links) return;

    // expose nav height to CSS (used by mobile panel max-height calculation)
    const setNavHeightVar = () => {
        const h = nav.offsetHeight || 56;
        nav.style.setProperty('--site-nav-height', `${h}px`);
    };
    setNavHeightVar();
    // debounce resize updates
    let navResizeTimer = null;
    window.addEventListener('resize', () => {
        if (navResizeTimer) clearTimeout(navResizeTimer);
        navResizeTimer = setTimeout(setNavHeightVar, 120);
    });

    let navBackdrop = null;

    const createBackdrop = () => {
        if (navBackdrop) return;
        navBackdrop = document.createElement('div');
        navBackdrop.className = 'nav-backdrop';
        navBackdrop.tabIndex = -1;
        document.body.appendChild(navBackdrop);
        navBackdrop.addEventListener('click', closeMenu);
    };

    const removeBackdrop = () => {
        if (!navBackdrop) return;
        navBackdrop.removeEventListener('click', closeMenu);
        document.body.removeChild(navBackdrop);
        navBackdrop = null;
    };

    const closeMenu = () => {
        nav.classList.remove("nav-open");
        links.classList.remove("active");
        toggle.setAttribute("aria-expanded", "false");
        document.body.classList.remove('nav-open');
        removeBackdrop();
    };

    toggle.addEventListener("click", () => {
        const isOpen = nav.classList.toggle("nav-open");
        links.classList.toggle("active", isOpen);
        toggle.setAttribute("aria-expanded", String(isOpen));
        // prevent background scroll when mobile nav is open
        document.body.classList.toggle('nav-open', isOpen);
        if (isOpen) createBackdrop(); else removeBackdrop();
    });

    links.querySelectorAll("a").forEach(link => link.addEventListener("click", closeMenu));

    document.addEventListener("click", (event) => {
        // only close if menu is open and click occurred outside the nav
        if (nav.classList.contains('nav-open') && !nav.contains(event.target)) {
            closeMenu();
        }
    });

    // Close mobile nav on Escape for better keyboard UX
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeMenu();
    });
}

function setupHeroSearch() {
    const search = document.getElementById("hero-search");
    if (!search) return;

    const goToExplore = () => {
        const query = search.value.trim();
        const url = query ? `explore.html?query=${encodeURIComponent(query)}` : "explore.html";
        window.location.href = url;
    };

    // Lazily fetch project data (name + tags) for autocomplete the first time
    // the user interacts with the hero search box. Reuses the existing
    // /projects endpoint, so no backend changes are required.
    const ensureHeroSearchIndex = async () => {
        if (heroSearchIndex) return heroSearchIndex;
        try {
            const response = await fetch(`${API_URL}/projects`);
            const projects = await response.json();
            if (response.ok && Array.isArray(projects)) {
                heroSearchIndex = buildSearchIndex(projects);
            }
        } catch (error) {
            console.error("Error loading autocomplete data:", error);
        }
        return heroSearchIndex;
    };

    search.addEventListener("focus", async () => {
        await ensureHeroSearchIndex();
        // If the index finished loading while the user was already typing,
        // refresh suggestions immediately instead of waiting for the next keystroke.
        if (document.activeElement === search && search.value.trim()) {
            search.dispatchEvent(new Event("input"));
        }
    }, { once: true });

    attachAutocomplete(search, {
        getIndex: () => heroSearchIndex,
        onSelect: goToExplore,
        onSubmit: goToExplore,
    });

    const searchBtn = document.querySelector(".btn-search");
    if (searchBtn) {
        searchBtn.addEventListener("click", goToExplore);
    }
}

function setupProjectPage() {
    const container = document.getElementById("projects-container");
    if (!container) return;

    const search = document.getElementById("project-search");
    const tagFilter = document.getElementById("tag-filter");
    const difficultyFilter = document.getElementById("difficulty-filter");
    const sortFilter = document.getElementById("sort-filter");
    const resetButton = document.getElementById("reset-project-filters");

    const triggerFetch = () => {
        updateActiveFiltersSummary();
        fetchProjects();
    };
    let debounceTimer;

    if (search) {
        search.addEventListener("input", () => {
            window.clearTimeout(debounceTimer);
            debounceTimer = window.setTimeout(triggerFetch, 180);
        });

        // Autocomplete reuses the project list already fetched by
        // loadProjectFilters() below, so no extra network calls are made.
        attachAutocomplete(search, {
            getIndex: () => projectSearchIndex,
            onSelect: () => triggerFetch(),
            onSubmit: () => triggerFetch(),
        });
    }

    [tagFilter, difficultyFilter, sortFilter].forEach((element) => {
        if (element) element.addEventListener("change", triggerFetch);
    });

    if (resetButton) {
        resetButton.addEventListener("click", () => {
            if (search) search.value = "";
            if (tagFilter) tagFilter.value = "";
            if (difficultyFilter) difficultyFilter.value = "";
            if (sortFilter) sortFilter.value = "";

            updateActiveFiltersSummary();

            if (typeof setupCustomDropdowns === "function") {
                setupCustomDropdowns();
            }

            fetchProjects();
        });
    }

    renderStatusPanel(container, {
        title: "Loading projects",
        message: "Fetching curated repositories from OpenForge...",
        loading: true,
    });

    const initialLoadTimer = window.setTimeout(() => {
        renderStatusPanel(container, {
            title: "Loading projects",
            message: "Waking up the server - this can take up to 40 seconds on the first load.",
            loading: true,
        });
    }, COLD_START_DELAY_MS);

    loadProjectFilters().then(() => {
        window.clearTimeout(initialLoadTimer);
        const params = new URLSearchParams(window.location.search);
        if (search && params.get("query")) {
          search.value = params.get("query");
        }

        updateActiveFiltersSummary();
        fetchProjects();
    });
}

// The "My Skills" panel. Scores are worked out in match.js, in the browser only.
function setupSkillsPanel() {
    const panel = document.getElementById("skills-panel");
    const form = document.getElementById("skills-form");
    const summary = document.getElementById("skills-summary");
    if (!panel || !form || !summary) return;

    const defaultSummary = summary.textContent;
    skillPreferences = OpenForgeMatch.loadPreferences();

    form.querySelectorAll("[data-skill-group]").forEach((group) => {
        const name = group.dataset.skillGroup;
        const isSingle = name === "experience";

        OpenForgeMatch.OPTIONS[name].forEach((option) => {
            const label = document.createElement("label");
            label.className = "skill-option";
            const input = document.createElement("input");
            input.type = isSingle ? "radio" : "checkbox";
            input.name = name;
            input.value = option;
            // defaultChecked stays false, so the reset button really clears saved choices.
            input.checked = isSingle ? skillPreferences.experience === option : skillPreferences[name].includes(option);
            const text = document.createElement("span");
            text.textContent = option;
            label.append(input, text);
            group.querySelector(".skills-options").appendChild(label);
        });
    });

    const updateSummary = (saved = true) => {
        const { languages, frameworks, interests, experience } = skillPreferences;
        const chosen = [...languages, ...frameworks, ...interests, experience].filter(Boolean);
        summary.textContent = chosen.length ? chosen.join(", ") : defaultSummary;
        if (!saved && chosen.length) summary.textContent += " (not saved: this browser blocks storage)";
    };

    const applyChoices = () => {
        const data = new FormData(form);
        skillPreferences = OpenForgeMatch.cleanPreferences({
            languages: data.getAll("languages"),
            frameworks: data.getAll("frameworks"),
            interests: data.getAll("interests"),
            experience: data.get("experience"),
        });
        updateSummary(OpenForgeMatch.savePreferences(skillPreferences));
        // Only the scores change, so the loaded projects are used again.
        if (shownProjects) renderProjects(shownProjects);
    };

    form.addEventListener("change", applyChoices);
    form.addEventListener("submit", (event) => event.preventDefault());
    // The reset event fires before the fields are cleared.
    form.addEventListener("reset", () => window.setTimeout(applyChoices, 0));

    updateSummary();
}

function renderMatch(match) {
    const box = document.createElement("div");
    box.className = "match";

    const score = document.createElement("strong");
    score.textContent = `${match.score}% Match`;
    box.appendChild(score);

    const track = document.createElement("div");
    track.className = "match-track";
    track.setAttribute("aria-hidden", "true");
    const bar = document.createElement("div");
    bar.className = "match-bar";
    bar.style.width = `${match.score}%`;
    track.appendChild(bar);
    box.appendChild(track);

    if (match.reasons.length) {
        const reasons = document.createElement("p");
        reasons.className = "match-reasons";
        reasons.textContent = match.reasons.join(" ");
        box.appendChild(reasons);
    }
    return box;
}

function setupIssuePage() {
    const container = document.getElementById("issues-container");
    if (!container) return;

    const search = document.getElementById("issue-search");
    const resetButton = document.getElementById("reset-issue-filters");
    const refreshButton = document.getElementById("refresh-issues");
    let debounceTimer;

    if (search) {
        search.addEventListener("input", () => {
            window.clearTimeout(debounceTimer);
            debounceTimer = window.setTimeout(fetchIssues, 180);
        });
    }

    if (resetButton) {
        resetButton.addEventListener("click", () => {
            if (search) search.value = "";
            fetchIssues();
        });
    }

    if (refreshButton) {
        refreshButton.addEventListener("click", fetchIssues);
    }

    fetchIssues();
}

function setupAddProjectForm() {
    const form = document.getElementById("add-project-form");
    if (form) form.addEventListener("submit", submitProject);
}

function getProjectFilters() {
    return {
        query: document.getElementById("project-search")?.value.trim() || "",
        tag: document.getElementById("tag-filter")?.value || "",
        difficulty: document.getElementById("difficulty-filter")?.value || "",
        sort: document.getElementById("sort-filter")?.value || "",
    };
}

function updateActiveFiltersSummary() {
    const summaryContainer = document.getElementById("active-filters-list");
    if (!summaryContainer) return;

    const filters = getProjectFilters();
    const activeFilters = [];

    if (filters.query) {
        activeFilters.push({
            label: "Search",
            value: filters.query,
        });
    }

    if (filters.tag) {
        activeFilters.push({
            label: "Technology",
            value: filters.tag,
        });
    }

    if (filters.difficulty) {
        activeFilters.push({
            label: "Difficulty",
            value: filters.difficulty,
        });
    }

    if (filters.sort) {
        const sortLabels = {
            name: "Name (A-Z)",
            difficulty: "Difficulty",
            oldest: "Oldest",
        };

        activeFilters.push({
            label: "Sort",
            value: sortLabels[filters.sort] || filters.sort,
        });
    }

    summaryContainer.innerHTML = "";

    if (!activeFilters.length) {
        const emptyChip = document.createElement("span");
        emptyChip.className = "filter-chip";
        emptyChip.textContent = "None";
        summaryContainer.appendChild(emptyChip);
        return;
    }

    activeFilters.forEach((filter) => {
        const chip = document.createElement("span");
        chip.className = "filter-chip";
        chip.textContent = `${filter.label}: ${filter.value}`;
        summaryContainer.appendChild(chip);
    });
}

function setMessage(elementId, text, type) {
    const element = document.getElementById(elementId);
    if (!element) return;

    element.textContent = text;
    element.classList.remove("is-success", "is-error");

    if (type === "success") element.classList.add("is-success");
    else if (type === "error") element.classList.add("is-error");
}

function renderStatusPanel(container, { title, message, variant = "", loading = false }) {
    if (!container) return;

    setContainerBusy(container, loading);

    let content = '';
    if (loading) content += `<div class="spinner" aria-hidden="true"></div>`;
    if (title) content += `<strong>${title}</strong>`;
    if (message) content += `<p>${message}</p>`;

    container.innerHTML = `
        <div class="status-panel ${variant}" role="${variant === 'is-error' ? 'alert' : 'status'}">
            ${content}
        </div>
    `;
}

function setContainerBusy(container, isBusy) {
    if (container) container.setAttribute("aria-busy", String(isBusy));
}

// ============================================================
// MODERNIZED TEMPLATE RENDERERS
// ============================================================

function renderProjects(projects) {
    const container = document.getElementById("projects-container");
    if (!container) return;

    setContainerBusy(container, false);
    container.innerHTML = '';

    if (!projects.length) {

        renderStatusPanel(container, {
            title: "No projects found",
            message: "Try adjusting your search or filters to discover more repositories.",
        });
        return;
    }

    // Without chosen skills this keeps the order and gives no match.
    const preferences = skillPreferences || OpenForgeMatch.cleanPreferences(null);
    const hasChosenSort = Boolean(getProjectFilters().sort);

    OpenForgeMatch.rankProjects(projects, preferences, hasChosenSort).forEach(({ project, match }) => {
        const difficulty = project.difficulty || "Medium";

        const article = document.createElement('article');
        article.className = `card card-${difficulty.toLowerCase()}`;

        const header = document.createElement('div');
        header.className = 'card-header';
        const badge = document.createElement('span');
        badge.className = `badge badge-${difficulty.toLowerCase()}`;
        badge.textContent = difficulty;
        header.appendChild(badge);
        if (match && match.isBest) {
            const bestBadge = document.createElement('span');
            bestBadge.className = 'badge badge-best';
            bestBadge.textContent = 'Best Match';
            header.appendChild(bestBadge);
        }
        article.appendChild(header);

        const title = document.createElement('h3');
        title.textContent = project.name || 'Untitled project';
        article.appendChild(title);
        if (match) article.appendChild(renderMatch(match));

        const desc = document.createElement('p');
        desc.textContent = project.description || 'No description provided.';
        article.appendChild(desc);

        const tagContainer = document.createElement('div');
        tagContainer.className = 'tag-container';
        (project.tags || []).forEach(tag => {
            const span = document.createElement('span');
            span.className = 'tag';
            span.textContent = tag;
            tagContainer.appendChild(span);
        });
        article.appendChild(tagContainer);

        const actions = document.createElement('div');
        actions.className = 'card-actions';
        const link = document.createElement('a');
        link.className = 'btn btn-primary';
        link.href = `project.html?id=${project.id}`;
        link.textContent = 'View Details';
        actions.appendChild(link);
        article.appendChild(actions);

        container.appendChild(article);
    });
}

function renderIssues(issues, replace = true) {
    const container = document.getElementById("issues-container");
    if (!container) return;

    setContainerBusy(container, false);
    if (replace) {
        container.innerHTML = '';
    }

    issues.forEach(issue => {
        const article = document.createElement('article');
        article.className = 'card card-gfi';

        const header = document.createElement('div');
        header.className = 'card-header';
        const badge = document.createElement('span');
        badge.className = 'badge badge-easy';
        badge.textContent = 'Good First Issue';
        header.appendChild(badge);
        article.appendChild(header);

        const title = document.createElement('h3');
        title.textContent = issue.title || 'Untitled issue';
        article.appendChild(title);

        const repoPara = document.createElement('p');
        repoPara.textContent = 'Repository: ';
        const repoLink = document.createElement('a');
        repoLink.href = issue.repoLink || '#';
        repoLink.target = '_blank';
        repoLink.rel = 'noopener noreferrer';
        repoLink.className = 'card-link';
        repoLink.textContent = formatRepoLabel(issue.repoLink);
        repoPara.appendChild(repoLink);
        article.appendChild(repoPara);

        const actions = document.createElement('div');
        actions.className = 'card-actions';
        const issueAnchor = document.createElement('a');
        issueAnchor.href = issue.issueLink || '#';
        issueAnchor.target = '_blank';
        issueAnchor.rel = 'noopener noreferrer';
        issueAnchor.className = 'btn btn-primary';
        issueAnchor.textContent = 'Go to Issue';
        actions.appendChild(issueAnchor);
        article.appendChild(actions);

        container.appendChild(article);
    });
}

function renderLoadMoreButton() {
    const container = document.getElementById("issues-container");
    if (!container) return;

    // Remove existing if any
    const existingBtn = document.getElementById("load-more-btn-container");
    if (existingBtn) existingBtn.remove();

    const endIdx = currentIssuePage * ISSUES_PER_PAGE;
    if (endIdx < allIssues.length) {
        const btnContainer = document.createElement("div");
        btnContainer.className = "load-more-container";
        btnContainer.id = "load-more-btn-container";

        const btn = document.createElement("button");
        btn.className = "btn btn-primary load-more-btn";
        btn.textContent = "Load More Issues";
        btn.addEventListener("click", loadMoreIssues);

        btnContainer.appendChild(btn);
        container.parentNode.insertBefore(btnContainer, container.nextSibling);
    }
}

function loadMoreIssues() {
    currentIssuePage++;
    const startIdx = (currentIssuePage - 1) * ISSUES_PER_PAGE;
    const endIdx = currentIssuePage * ISSUES_PER_PAGE;
    const nextIssues = allIssues.slice(startIdx, endIdx);

    renderIssues(nextIssues, false);
    renderLoadMoreButton();
}

function populateTagFilter(projects) {
    const tagFilter = document.getElementById("tag-filter");
    if (!tagFilter) return;

    const tags = new Set();
    projects.forEach((project) => {
        (project.tags || []).forEach((tag) => tags.add(tag));
    });

    const selectedValue = tagFilter.value;

    tagFilter.innerHTML = '';
    const defaultOption = document.createElement('option');
    defaultOption.value = '';
    defaultOption.textContent = 'All technologies';
    tagFilter.appendChild(defaultOption);

    Array.from(tags).sort((a, b) => a.localeCompare(b)).forEach((tag) => {
        const option = document.createElement('option');
        option.value = tag;
        option.textContent = tag;
        tagFilter.appendChild(option);
    });

    tagFilter.value = selectedValue;
    // initialize custom dropdowns after the native select is populated
    if (typeof setupCustomDropdowns === 'function') {
        setupCustomDropdowns();
    }
}

// ============================================================
// CUSTOM DROPDOWN UI ENGINE
// ============================================================

function setupCustomDropdowns() {
    const selects = document.querySelectorAll('select.filter-control');

    selects.forEach(select => {
        // If a custom UI already exists, remove it (refresh)
        if (select.nextElementSibling && select.nextElementSibling.classList.contains('custom-select')) {
            select.nextElementSibling.remove();
        }

        // Hide the native select
        select.style.display = 'none';

        // Build custom select container
        const customSelect = document.createElement('div');
        customSelect.className = 'custom-select';

        const trigger = document.createElement('div');
        trigger.className = 'custom-select-trigger';
        const selectedOpt = select.options[select.selectedIndex];
        trigger.innerHTML = `
            <span>${selectedOpt ? selectedOpt.text : 'Select...'}</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="transition: transform 0.2s;">
                <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
        `;

        const optionsContainer = document.createElement('div');
        optionsContainer.className = 'custom-select-options';

        Array.from(select.options).forEach(option => {
            const optEl = document.createElement('div');
            optEl.className = 'custom-option' + (option.selected ? ' selected' : '');
            optEl.textContent = option.text;
            optEl.dataset.value = option.value;

            optEl.addEventListener('click', function (e) {
                e.stopPropagation();
                select.value = this.dataset.value;
                trigger.querySelector('span').textContent = this.textContent;
                optionsContainer.querySelectorAll('.custom-option').forEach(el => el.classList.remove('selected'));
                this.classList.add('selected');
                customSelect.classList.remove('open');
                select.dispatchEvent(new Event('change'));
            });

            optionsContainer.appendChild(optEl);
        });

        customSelect.appendChild(trigger);
        customSelect.appendChild(optionsContainer);
        select.parentNode.insertBefore(customSelect, select.nextSibling);

        trigger.addEventListener('click', function (e) {
            e.stopPropagation();
            document.querySelectorAll('.custom-select').forEach(cs => {
                if (cs !== customSelect) cs.classList.remove('open');
            });
            customSelect.classList.toggle('open');
        });
    });

    document.addEventListener('click', function () {
        document.querySelectorAll('.custom-select').forEach(cs => cs.classList.remove('open'));
    });
}

function formatRepoLabel(repoLink) {
    if (!repoLink) return "View repository";
    try {
        const parts = new URL(repoLink).pathname.split("/").filter(Boolean);
        if (parts.length >= 2) return `${parts[0]}/${parts[1]}`;
    } catch (error) {
        return "View repository";
    }
    return "View repository";
}

// ============================================================
// AUTOCOMPLETE ENGINE
// Client-side only: reuses project data already fetched via the
// existing /projects endpoint. No backend changes, no dependencies.
// ============================================================

function buildSearchIndex(projects) {
    return (projects || []).map((project) => ({
        name: project.name || "",
        tags: project.tags || [],
    }));
}

function getAutocompleteMatches(query, index, limit = 8) {
    if (!query || !index || !index.length) return [];

    const q = query.toLowerCase();
    const seen = new Set();
    const matches = [];

    // Project name matches first
    index.forEach((item) => {
        const key = item.name.toLowerCase();
        if (item.name && key.includes(q) && !seen.has(key)) {
            matches.push({ type: "project", value: item.name });
            seen.add(key);
        }
    });

    // Then technology/tag matches
    index.forEach((item) => {
        (item.tags || []).forEach((tag) => {
            const key = tag.toLowerCase();
            if (tag && key.includes(q) && !seen.has(key)) {
                matches.push({ type: "tag", value: tag });
                seen.add(key);
            }
        });
    });

    return matches.slice(0, limit);
}

function ensureAutocompleteStyles() {
    if (document.getElementById("autocomplete-styles")) return;

    const style = document.createElement("style");
    style.id = "autocomplete-styles";
    style.textContent = `
        .autocomplete-list {
            position: absolute;
            z-index: 1000;
            background: var(--surface, #ffffff);
            border: 1px solid var(--border, #e5e5e5);
            border-radius: var(--radius-md, 12px);
            max-height: 280px;
            overflow-y: auto;
            list-style: none;
            margin: 0;
            padding: 6px;
            box-shadow: var(--shadow-lg, 0 10px 30px -10px rgba(0, 0, 0, 0.08));
            box-sizing: border-box;
            font-family: inherit;
            color: var(--text, #0a0a0a);
        }
        .autocomplete-list[hidden] { display: none; }
        .autocomplete-option {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 9px 12px;
            border-radius: var(--radius-sm, 8px);
            cursor: pointer;
            font-size: 0.92rem;
            color: var(--text, #0a0a0a);
        }
        .autocomplete-option:hover,
        .autocomplete-option.is-active {
            background: var(--surface-strong, #f4f4f5);
        }
        .autocomplete-option-type {
            font-size: 0.68rem;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            color: var(--text-soft, #737373);
            white-space: nowrap;
        }
    `;
    document.head.appendChild(style);
}

function positionAutocompleteList(input, list) {
    const rect = input.getBoundingClientRect();
    list.style.left = `${rect.left + window.scrollX}px`;
    list.style.top = `${rect.bottom + window.scrollY + 6}px`;
    list.style.width = `${rect.width}px`;
}

/**
 * Wires a text input up with a live, keyboard-navigable suggestion list.
 *
 * IMPORTANT: this never modifies the input's existing DOM structure (no
 * wrapping, no reparenting) so it can't interfere with the page's existing
 * layout/CSS for the search bar. The suggestion list is appended to
 * <body> and positioned to float under the input via getBoundingClientRect().
 *
 * @param {HTMLInputElement} input
 * @param {Object} options
 * @param {() => Array} options.getIndex - returns the current searchable index (array of {name, tags})
 * @param {(value: string) => void} options.onSelect - called after a suggestion is chosen and the field is populated
 * @param {() => void} [options.onSubmit] - called on Enter when no suggestion is highlighted (default search behavior)
 */
function attachAutocomplete(input, { getIndex, onSelect, onSubmit }) {
    if (!input) return;

    ensureAutocompleteStyles();

    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("autocomplete", "off");

    const list = document.createElement("ul");
    list.className = "autocomplete-list";
    list.hidden = true;
    list.setAttribute("role", "listbox");
    document.body.appendChild(list);

    let currentMatches = [];
    let activeIndex = -1;

    const closeList = () => {
        list.hidden = true;
        list.innerHTML = "";
        currentMatches = [];
        activeIndex = -1;
        input.setAttribute("aria-expanded", "false");
    };

    const renderMatches = () => {
        list.innerHTML = "";

        if (!currentMatches.length) {
            closeList();
            return;
        }

        currentMatches.forEach((match, index) => {
            const item = document.createElement("li");
            item.className = "autocomplete-option" + (index === activeIndex ? " is-active" : "");
            item.setAttribute("role", "option");
            item.dataset.index = String(index);

            const label = document.createElement("span");
            label.textContent = match.value;
            item.appendChild(label);

            const typeTag = document.createElement("span");
            typeTag.className = "autocomplete-option-type";
            typeTag.textContent = match.type === "tag" ? "Tech" : "Project";
            item.appendChild(typeTag);

            // mousedown (not click) fires before the input's blur event,
            // so the selection isn't lost when the list closes
            item.addEventListener("mousedown", (event) => {
                event.preventDefault();
                selectMatch(match);
            });

            list.appendChild(item);
        });

        positionAutocompleteList(input, list);
        list.hidden = false;
        input.setAttribute("aria-expanded", "true");
    };

    const selectMatch = (match) => {
        input.value = match.value;
        closeList();
        if (typeof onSelect === "function") onSelect(match.value);
    };

    const refreshMatches = () => {
        const index = getIndex();
        currentMatches = getAutocompleteMatches(input.value.trim(), index);
        activeIndex = -1;
        renderMatches();
    };

    input.addEventListener("input", refreshMatches);

    // Re-show suggestions when the field regains focus (e.g. after Escape
    // closed the list, or after clicking away and back) as long as it
    // still has text in it.
    input.addEventListener("focus", () => {
        if (input.value.trim()) refreshMatches();
    });

    input.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown") {
            if (list.hidden || !currentMatches.length) return;
            event.preventDefault();
            activeIndex = (activeIndex + 1) % currentMatches.length;
            renderMatches();
        } else if (event.key === "ArrowUp") {
            if (list.hidden || !currentMatches.length) return;
            event.preventDefault();
            activeIndex = (activeIndex - 1 + currentMatches.length) % currentMatches.length;
            renderMatches();
        } else if (event.key === "Enter") {
            event.preventDefault();
            if (!list.hidden && activeIndex >= 0 && currentMatches[activeIndex]) {
                selectMatch(currentMatches[activeIndex]);
            } else {
                closeList();
                if (typeof onSubmit === "function") onSubmit();
            }
        } else if (event.key === "Escape") {
            event.preventDefault();
            closeList();
        }
    });

    // Keep the floating list glued under the input as the page scrolls/resizes
    window.addEventListener(
        "scroll",
        () => {
            if (!list.hidden) positionAutocompleteList(input, list);
        },
        true
    );
    window.addEventListener("resize", () => {
        if (!list.hidden) positionAutocompleteList(input, list);
    });

    document.addEventListener("click", (event) => {
        if (event.target === input || list.contains(event.target)) return;
        closeList();
    });
}

// ============================================================
// API CALLS
// ============================================================

async function loadProjectFilters() {
    const tagFilter = document.getElementById("tag-filter");
    if (!tagFilter) return;

    try {
        const response = await fetch(`${API_URL}/projects`);
        const projects = await response.json();

        if (!response.ok) throw new Error(projects.error || "Error loading filters");
        if (!Array.isArray(projects)) throw new Error("Invalid project data received");

        // Reuse this already-fetched project list to power the search-bar
        // autocomplete on the explore page, instead of making another call.
        projectSearchIndex = buildSearchIndex(projects);

        populateTagFilter(projects);
    } catch (error) {
        console.error("Error loading project filters:", error);
    }
}

//me
function renderProjectSkeletons(container, count = 6) {
    container.innerHTML = "";

    for (let i = 0; i < count; i++) {
        container.innerHTML += `
            <article class="card skeleton-card">
                <div class="skeleton skeleton-title"></div>
                <div class="skeleton skeleton-text"></div>
                <div class="skeleton skeleton-text"></div>
                <div class="skeleton skeleton-button"></div>
            </article>
        `;
    }
}

async function fetchProjects() {
    const container = document.getElementById("projects-container");
    shownProjects = null;

    renderProjectSkeletons(container);

    const coldStartTimer = window.setTimeout(() => {
        renderStatusPanel(container, {
            title: "Loading projects",
            message: "Waking up the server - this can take up to 40 seconds on the first load.",
            loading: true,
        });
    }, COLD_START_DELAY_MS);

    try {
        const filters = getProjectFilters();
        const params = new URLSearchParams();

        Object.entries(filters).forEach(([key, value]) => {
            if (value) params.set(key, value);
        });

        const url = params.toString() ? `${API_URL}/projects?${params.toString()}` : `${API_URL}/projects`;
        const response = await fetch(url);
        const payload = await response.json();

        if (!response.ok) throw new Error(payload.error || "Failed to load projects");
        if (!Array.isArray(payload)) throw new Error("Invalid project data received");

        shownProjects = payload;
        renderProjects(payload);
    } catch (error) {
        console.error("Error fetching projects:", error);
        renderStatusPanel(container, {
            title: "Unable to load projects",
            message: "Make sure the Flask backend is running on https://openforge-48r0.onrender.com.",
            variant: "is-error",
        });
    } finally {
        window.clearTimeout(coldStartTimer);
    }
}

async function fetchIssues() {
    const container = document.getElementById("issues-container");
    const search = document.getElementById("issue-search")?.value.trim() || "";

    //me
    function renderIssueSkeletons(container, count = 6) {
        container.innerHTML = "";

        for (let i = 0; i < count; i++) {

            container.innerHTML += `
        <article class="card skeleton-card">
            <div class="skeleton skeleton-title"></div>
            <div class="skeleton skeleton-text"></div>
            <div class="skeleton skeleton-button"></div>
        </article>
        `;

        }
    }
    //me

    renderIssueSkeletons(container);

    const coldStartTimer = window.setTimeout(() => {
        renderStatusPanel(container, {
            title: "Loading issues",
            message: "Waking up the server - this can take up to 40 seconds on the first load.",
            loading: true,
        });
    }, COLD_START_DELAY_MS);

    try {
        const params = new URLSearchParams();
        if (search) params.set("query", search);

        const url = params.toString() ? `${API_URL}/issues?${params.toString()}` : `${API_URL}/issues`;
        const response = await fetch(url);
        const payload = await response.json();

        if (!response.ok) throw new Error(payload.error || "Failed to load issues");
        if (!Array.isArray(payload) || !payload.length) {
            renderStatusPanel(container, {
                title: search ? "No matching issues" : "No issues available",
                message: search
                    ? "Try a different search term or clear the filter."
                    : "Check back later or submit a project with open good-first issues.",
            });
            // Also remove load more button if present
            const existingBtn = document.getElementById("load-more-btn-container");
            if (existingBtn) existingBtn.remove();
            return;
        }

        allIssues = payload;
        currentIssuePage = 1;

        const firstPage = allIssues.slice(0, ISSUES_PER_PAGE);
        renderIssues(firstPage, true);
        renderLoadMoreButton();
    } catch (error) {
        console.error("Error fetching issues:", error);
        renderStatusPanel(container, {
            title: "Unable to load issues",
            message: "GitHub may be unavailable or the rate limit was exceeded. Try again shortly.",
            variant: "is-error",
        });
    } finally {
        window.clearTimeout(coldStartTimer);
    }
}

async function submitProject(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const submitButton = form.querySelector('button[type="submit"]');
    const messageId = "form-message";

    // Clear any previous field error states
    form.querySelectorAll('.is-error').forEach((el) => el.classList.remove('is-error'));
    form.querySelectorAll('.field-error').forEach((el) => el.remove());

    setMessage(messageId, "Submitting project...", "");
    if (submitButton) submitButton.disabled = true;

    const tagsInput = document.getElementById("tags").value;
    const projectData = {
        name: document.getElementById("name").value.trim(),
        description: document.getElementById("description").value.trim(),
        githubUrl: document.getElementById("githubUrl").value.trim(),
        tags: tagsInput.split(",").map((tag) => tag.trim()).filter(Boolean),
        difficulty: document.getElementById("difficulty").value,
    };

    try {
        const response = await fetch(`${API_URL}/projects`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(projectData),
        });

        const payload = await response.json();

        if (!response.ok) {
            // If the server returned field-level validation errors, show them inline using template string injection
            if (payload.fields && typeof payload.fields === 'object') {
                Object.keys(payload.fields).forEach((fieldName) => {
                    const input = document.getElementById(fieldName);
                    if (input) {
                        input.classList.add('is-error');
                        input.insertAdjacentHTML('afterend', `<div class="field-error">${payload.fields[fieldName]}</div>`);
                    }
                });
                setMessage(messageId, 'Please fix the highlighted fields.', 'error');
                return;
            }

            const fieldErrors = payload.error || "Failed to add project.";
            setMessage(messageId, fieldErrors, "error");
            return;
        }

        setMessage(messageId, "Project added successfully! Redirecting...", "success");
        form.reset();
        window.setTimeout(() => {
            window.location.href = "explore.html";
        }, 1200);
    } catch (error) {
        console.error("Error submitting project:", error);
        setMessage(messageId, "Could not reach the server. Is the backend running?", "error");
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
}

// ============================================================
// PROJECT DETAILS PAGE ENGINE
// ============================================================

async function setupProjectDetailsPage() {
    const container = document.getElementById("project-details-container");
    if (!container) return; // Only runs on project.html

    const params = new URLSearchParams(window.location.search);
    const projectId = parseInt(params.get("id"), 10);

    if (!projectId) {
        renderStatusPanel(container, {
            title: "Invalid Project",
            message: "No project ID provided in the URL.",
            variant: "is-error"
        });
        return;
    }

    try {
        // 1. Fetch the project list to find our specific project
        const response = await fetch(`${API_URL}/projects`);
        const projects = await response.json();
        
        if (!response.ok || !Array.isArray(projects)) {
            throw new Error("Failed to load project database.");
        }

        const project = projects.find(p => p.id === projectId);
        if (!project) {
            renderStatusPanel(container, {
                title: "Project Not Found",
                message: "The requested project does not exist or has been removed.",
                variant: "is-error"
            });
            return;
        }

        document.title = `OpenForge | ${project.name}`;

        // 2. Try to get owner/repo for GitHub API calls
        let owner = "";
        let repo = "";
        try {
            const urlObj = new URL(project.githubUrl);
            const parts = urlObj.pathname.split("/").filter(Boolean);
            if (parts.length >= 2) {
                owner = parts[0];
                repo = parts[1].replace(".git", "");
            }
        } catch (e) {}

        let githubData = null;
        let repoIssues = [];

        // 3. Fetch live GitHub stats client-side to prevent backend changes
        if (owner && repo) {
            try {
                const ghRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`);
                if (ghRes.ok) {
                    githubData = await ghRes.json();
                }
            } catch (e) {
                console.error("GitHub API fetch failed:", e);
            }

            // 4. Reuse existing backend issues endpoint and filter locally
            try {
                // The backend /api/issues endpoint expects query to search
                // To get all issues, we can just fetch /api/issues
                // We fetch issues and filter by repoLink
                const issuesRes = await fetch(`${API_URL}/issues`);
                const allFetchedIssues = await issuesRes.json();
                if (issuesRes.ok && Array.isArray(allFetchedIssues)) {
                    repoIssues = allFetchedIssues.filter(i => {
                        return i.repoLink && i.repoLink.toLowerCase().includes(`${owner.toLowerCase()}/${repo.toLowerCase()}`);
                    });
                }
            } catch (e) {
                console.error("Issues fetch failed:", e);
            }
        }

        // 5. Fetch README HTML
        let readmeHtml = null;
        if (owner && repo) {
            try {
                const readmeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/readme`, {
                    headers: { "Accept": "application/vnd.github.v3.html" }
                });
                if (readmeRes.ok) {
                    readmeHtml = await readmeRes.text();
                }
            } catch (e) {
                console.error("README fetch failed:", e);
            }
        }

        // 6. Render the UI
        renderProjectDetails(container, project, githubData, repoIssues, readmeHtml);

    } catch (error) {
        console.error("Error setting up project details:", error);
        renderStatusPanel(container, {
            title: "Unable to load project",
            message: "There was a problem communicating with the server.",
            variant: "is-error"
        });
    }
}

function renderProjectDetails(container, project, ghData, issues, readmeHtml) {
    setContainerBusy(container, false);
    
    // Parse GitHub Stats safely
    const stars = ghData ? ghData.stargazers_count : "N/A";
    const forks = ghData ? ghData.forks_count : "N/A";
    const watchers = ghData ? ghData.subscribers_count : "N/A";
    const openIssuesCount = ghData ? ghData.open_issues_count : "N/A";
    const language = ghData ? ghData.language : "N/A";
    const license = (ghData && ghData.license) ? ghData.license.name : "N/A";
    const homepage = (ghData && ghData.homepage) ? ghData.homepage : "";
    const ghTopics = (ghData && ghData.topics) ? ghData.topics : [];
    const avatarUrl = ghData && ghData.owner ? ghData.owner.avatar_url : "";
    const ownerName = ghData && ghData.owner ? ghData.owner.login : "GitHub User";
    const repoVisibility = ghData ? ghData.visibility : "Public";
    const updatedAt = ghData ? new Date(ghData.updated_at).toLocaleDateString() : "N/A";
    
    // Fallback for tags/topics
    const allTopics = [...new Set([...(project.tags || []), ...ghTopics])];

    const difficultyClass = project.difficulty ? project.difficulty.toLowerCase() : "medium";

    container.innerHTML = `
        <div class="project-details-grid">
            
            <header class="project-details-header">
                <div class="header-inner">
                    ${avatarUrl ? `<img src="${avatarUrl}" alt="${ownerName}" class="project-avatar">` : ''}
                    <div class="header-content">
                        <div class="header-badges">
                            <span class="badge badge-${difficultyClass}">${project.difficulty || "Medium"}</span>
                            <span class="badge badge-visibility">${repoVisibility}</span>
                        </div>
                        <h1 class="project-title">${project.name}</h1>
                        <p class="project-description">${ghData?.description || project.description}</p>
                        <div class="header-actions">
                            <a href="${project.githubUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 0.5rem;"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path></svg>
                                View on GitHub
                            </a>
                            ${homepage ? `<a href="${homepage}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">Homepage</a>` : ''}
                        </div>
                    </div>
                </div>
            </header>

            <div class="project-content">
                
                <div class="main-column">
                    <section class="card content-section">
                        <h2>About</h2>
                        <p class="about-text">${project.description}</p>
                        
                        <div class="topics-section">
                            <h3>Technologies & Topics</h3>
                            <div class="tag-container">
                                ${allTopics.length > 0 ? allTopics.map(t => `<span class="tag">${t}</span>`).join('') : '<span class="text-muted">No topics available</span>'}
                            </div>
                        </div>
                    </section>

                    <section class="card content-section" id="readme-section">
                        <h2>README Preview</h2>
                        <div class="readme-content">
                            ${readmeHtml ? 
                                `<div class="markdown-body" style="font-size: 0.95rem; line-height: 1.6; word-wrap: break-word;">${readmeHtml}</div>` : 
                                `<div class="readme-placeholder">
                                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5" class="readme-icon"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                                    <h3>README Preview Not Available</h3>
                                    <p>Unable to load the repository README.</p>
                                    <a href="${project.githubUrl}#readme" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">Read on GitHub</a>
                                </div>`
                            }
                        </div>
                    </section>
                </div>

                <div class="sidebar-column">
                    
                    <section class="card sidebar-section">
                        <h3>Repository Stats</h3>
                        <div class="stats-grid">
                            <div class="stat-box">
                                <span class="stat-label">Stars</span>
                                <strong class="stat-value">${stars}</strong>
                            </div>
                            <div class="stat-box">
                                <span class="stat-label">Forks</span>
                                <strong class="stat-value">${forks}</strong>
                            </div>
                            <div class="stat-box">
                                <span class="stat-label">Watchers</span>
                                <strong class="stat-value">${watchers}</strong>
                            </div>
                            <div class="stat-box">
                                <span class="stat-label">Open Issues</span>
                                <strong class="stat-value">${openIssuesCount}</strong>
                            </div>
                        </div>
                        <ul class="meta-list">
                            <li>
                                <span class="meta-label">Language</span>
                                <strong>${language}</strong>
                            </li>
                            <li>
                                <span class="meta-label">License</span>
                                <strong>${license}</strong>
                            </li>
                            <li>
                                <span class="meta-label">Last Updated</span>
                                <strong>${updatedAt}</strong>
                            </li>
                        </ul>
                    </section>

                    <section class="card sidebar-section">
                        <h3 class="sidebar-header">
                            Good First Issues
                            <span class="badge badge-easy">${issues.length}</span>
                        </h3>
                        
                        <div class="issues-list">
                            ${issues.length === 0 ? 
                                '<p class="text-muted">No good first issues found currently. Check back later!</p>' : 
                                issues.slice(0, 5).map(issue => `
                                    <a href="${issue.issueLink}" target="_blank" rel="noopener noreferrer" class="issue-link">
                                        <h4>${issue.title}</h4>
                                        <span class="badge badge-easy">Good First Issue</span>
                                    </a>
                                `).join('')
                            }
                        </div>
                        
                        ${issues.length > 5 ? `
                            <a href="${project.githubUrl}/issues?q=is%3Aopen+is%3Aissue+label%3A%22good+first+issue%22" target="_blank" rel="noopener noreferrer" class="btn btn-secondary view-all-btn">View All on GitHub</a>
                        ` : ''}
                    </section>
                </div>
            </div>
        </div>
    `;

    // Make the issue links interactive
    const issueLinks = container.querySelectorAll('.sidebar-column a[href*="issues/"]');
    issueLinks.forEach(link => {
        link.addEventListener('mouseenter', () => {
            link.style.borderColor = 'var(--primary)';
            link.style.background = 'var(--surface)';
        });
        link.addEventListener('mouseleave', () => {
            link.style.borderColor = 'var(--border)';
            link.style.background = 'var(--surface-strong)';
        });
    });
}
