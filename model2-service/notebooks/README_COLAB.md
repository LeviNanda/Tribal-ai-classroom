# Running Model 2 in Google Colab

Notebook: `Model2_Universal_AI_Teaching_Engine_Colab.ipynb`. It runs the source in your project ZIP.

## Steps
1. Open https://colab.research.google.com, choose **Upload**, and select the notebook. A CPU runtime is enough.
2. Run sections 2 to 7 in order. At section 3, upload the project ZIP and the textbook PDF (any file names).
3. In section 6, check the textbook shown, then run the next cell. OCR of a scanned book takes several minutes.
4. In section 7, read the text against the page images and add corrections to `TITLE_FIXES` / `TEXT_FIXES`.
5. In section 8, choose chapter, topic, sections and language. Then run 9.
6. In section 10, press Enter to continue, type an answer, `?question` for a doubt, or `stop` to pause.
7. Run section 11 for the recap. Section 12 (LLM) is optional and off by default.

"Run all" stops to wait at upload and at the classroom input box. That is expected.

## A new textbook
To change the textbook, run section 3 again, choose the new PDF, then run all the cells below it. For Hindi, Bengali,
Tamil or Telugu books add the language code to `OCR_LANGUAGES` in section 2. Only Odia has been tried on a real book.

## Keeping data
Set `USE_DRIVE = True` in section 6. Otherwise processed books and corrections are lost when the runtime ends.

## GPU
Not needed for the default setup. Useful only for a self-hosted LLM or the real speech models.
