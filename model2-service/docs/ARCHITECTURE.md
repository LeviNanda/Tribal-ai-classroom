# Architecture

    PDF -> ingest (text layer | Tesseract, cached per page) -> structure (metadata, units, chapters, topics)
        -> book.json -> rag (chunks -> Qdrant collection book_<id>)
    teacher selection -> teach.plan_lesson -> Classroom state machine <-> evaluate / doubt (RAG) / stt
        -> events (JSON over FastAPI); sessions in SQLite

Modules: ingest, structure, rag, teach, llm, stt, store, engine, api, cli.

**Isolation.** Each book has its own collection, and every search names one book id.

**Position.** The cursor is (step, sentence) and only `next` moves it. A sentence returned by `next` counts
as delivered; if a presenter is cut off mid-sentence it should replay that event's text.

**States.** teaching -> asking -> feedback -> teaching ... -> finished.

**Lesson content.** Every sentence in the selected sections is taught; there is no time limit.

**LLM safety.** Book and student text are passed as tagged data. Failed or malformed replies fall back to offline behaviour.
LLM output is not verified against the book, so a teacher should preview plans.

## Known limits
- Heuristics for structure were tuned on one Odia book. Expect corrections on other layouts.
- Topic headings are noisier than chapters (activity labels, some body lines).
- Teacher-guidance boxes are detected by heading only; some of their text can leak into topics.
- Pictures, diagrams and tables are not understood.
- One server process; one classroom request at a time, including LLM calls. No user accounts.
- Sessions keep their own lesson plan, so text corrections apply to new sessions.
