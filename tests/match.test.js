// Run with: node --test tests/match.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { projects } = require("../backend/data.json");
const match = require("../frontend/match.js");

const prefs = (value) => match.cleanPreferences(value);
const project = (name) => projects.find((item) => item.name === name);

test("gives no score without preferences and keeps the order", () => {
    assert.equal(match.scoreProject(project("OpenForge"), prefs({})), null);
    assert.deepEqual(match.rankProjects(projects, prefs({})).map((item) => item.project), projects);
});

test("scores a full match with an explanation", () => {
    const result = match.scoreProject(project("OpenForge"), prefs({ languages: ["Python"], frameworks: ["Flask"], experience: "Beginner" }));
    assert.equal(result.score, 100);
    assert.equal(result.isBest, true);
    assert.deepEqual(result.reasons, ["Matches your Python & Flask skills.", "Its difficulty suits your beginner level."]);
});

test("does not lower the score for skills the project does not need", () => {
    assert.equal(match.scoreProject(project("OpenForge"), prefs({ languages: ["Python", "Java", "C++"] })).score, 100);
});

test("gives nothing for a project that does not fit", () => {
    const result = match.scoreProject(project("Laravel"), prefs({ languages: ["Python"], interests: ["Mobile"] }));
    assert.deepEqual(result, { score: 0, isBest: false, reasons: [] });
});

test("counts experience by distance", () => {
    const score = (difficulty) => match.scoreProject({ name: "x", tags: [], difficulty }, prefs({ experience: "Beginner" })).score;
    assert.deepEqual(["Easy", "Medium", "Hard", undefined].map(score), [100, 50, 0, 50]);
});

test("compares whole tags, so Java does not match JavaScript", () => {
    assert.equal(match.scoreProject(project("React"), prefs({ languages: ["Java"] })).score, 0);
    assert.equal(match.scoreProject(project("React"), prefs({ languages: ["JavaScript"] })).score, 100);
});

test("reads the project name too, because Django has no Django tag", () => {
    assert.equal(match.scoreProject(project("Django"), prefs({ frameworks: ["Django"], interests: ["Backend"] })).score, 100);
});

test("puts the best matches first and keeps ties in their order", () => {
    const names = match.rankProjects(projects, prefs({ languages: ["Python"] })).map((item) => item.project.name);
    assert.deepEqual(names.slice(0, 4), ["OpenForge", "Hugging Face Transformers", "Django", "Awesome Python"]);
    assert.equal(names[4], "First Contributions");
});

test("keeps the order the user picked", () => {
    const ranked = match.rankProjects(projects, prefs({ languages: ["Python"] }), true);
    assert.deepEqual(ranked.map((item) => item.project), projects);
    assert.ok(ranked.every((item) => item.match !== null));
});

test("accepts projects without tags, name or difficulty", () => {
    assert.equal(match.scoreProject({}, prefs({ languages: ["Python"] })).score, 0);
    assert.equal(match.scoreProject({ tags: null }, prefs({ interests: ["AI/ML"] })).score, 0);
});

test("drops saved values that are not known", () => {
    const empty = { languages: [], frameworks: [], interests: [], experience: "" };
    for (const value of [null, "text", 3, [], { languages: "Python", experience: "Expert" }, { languages: ["toString"] }]) {
        assert.deepEqual(prefs(value), empty);
    }
});

test("works when the browser blocks storage", () => {
    assert.equal(match.hasPreferences(match.loadPreferences()), false);
    assert.equal(match.savePreferences(prefs({ languages: ["Python"] })), false);
});
