# Colab notebook test report (21 December 2026)

**Not run on Google Colab.** Executed in a Linux container (Ubuntu 24, Python 3.12.3, 1 CPU,
Tesseract 5.3.4, apt `ori` data) through a Jupyter kernel (nbclient). Typed input and choices were scripted.

## Runs
1. **Full textbook** (`3rd_EvsP.pdf`, 176 pages): all 19 code cells completed on the final notebook.
   OCR of all pages was done earlier in the same session with the project's `ingest.ingest` (auto language,
   about 2.3 s per page); the notebook reused that page cache and ran `Engine.process` itself.
2. **New book, OCR inside the notebook from scratch**: a 6-page PDF cut from the textbook
   (pages 1, 2, 15-18). All cells completed. This is not a second real textbook.

## Results
| Check | Result |
|---|---|
| ZIP found under a different name, extracted, imports from extracted copy | passed |
| pip install from requirements.txt | passed (packages were already present in the test environment from an earlier install into a new venv) |
| Tesseract `ori` | passed |
| Bundled tests | 11 passed, 2 skipped without the PDF; 2 real-book tests passed with the OCR cache |
| Ingestion of 176 pages | ready, language `ori`, class 3, Environmental Studies, 245 chunks |
| Structure | 4 units, 12 chapters located. Topic titles are noisy |
| Low-text pages 43, 84, 112, 176 | viewed: worksheet, Chapter 6 opener, Chapter 8 opener, blank notes page |
| Title and text correction through `model2.api` | passed (chapter 9 title, the name line on page 15) |
| Section, chapter, unit widgets | passed by setting values in code; clicking in a browser not tried |
| Partial sentence selection | passed (4 of 14 sentences) |
| Lesson plan, classroom, right and wrong fill-in-the-blank answers | passed |
| Doubt, pause, resume at saved position, completion tracking, recap | passed |
| Off-book doubt | refused |
| Mock voice | passed (no speech recognition involved) |
| Unreachable LLM | reported, stayed offline |

## Not tested
Google Colab itself (including its Tesseract version, which may differ and change OCR output), the upload
dialog, Google Drive, any real LLM, semantic evaluation, real speech recognition in any language,
a second real textbook, teaching in a language other than Odia, GPU.

## Source changes
| File | Change |
|---|---|
| `model2/teach.py` | Recap bug: stopping mid-topic could list sentences not yet taught. Reproduced, fixed, test added |
| `model2/llm.py` | Optional `LLM_API_KEY` for hosted servers; test added |
| `README.md`, `tests/test_engine.py` | documentation and the two tests |

Added: the notebook, its README and this report. The old `notebooks/colab.ipynb` is unchanged and superseded
(it expects a file named `model2.zip`). Test suite after changes, with the real book: 13 passed.

## Known limitations seen in this run
- OCR errors: chapter 9 title was read with its first words wrong; the girl's name on page 15 is misread;
  chapter 2 and 4 titles carry stray characters. Review text before class.
- `ch1.s1` is only banner debris. The notebook marks short sections and does not pre-select them,
  but selecting the whole chapter would include it.
- A book without a contents page or chapter headings becomes "Pages 1-10" blocks, including front matter.
- "How many brothers does Sneha have?" is still answered "not found" offline, although page 15 says two.
- Offline questions are mechanical fill-in-the-blanks. Doubts search the whole book, not only the lesson.
