# Teacher Review & Grading Reference

## MCP-only acceptance boundary (pilot)

For this project's teacher pilot acceptance, the teacher browser is used **only** for
personal sign-in and MFA through the packaged supported native login/Finish flow.
After sign-in, do not use the browser for teacher reads, downloads, assignment
creation, grading, returning work, or comments.

- Teacher acceptance actions must run through the actual Classroom **MCP** tools.
  Raw REST, CLI, or direct service-adapter calls are diagnostics only, never MCP proof.
- A student-side browser may prepare and submit a synthetic fixture. That is separate
  prerequisite evidence; it does not prove teacher MCP capability.
- Any teacher action performed through browser GUI is excluded from acceptance. GUI
  actions bypass the MCP operation journal, so an empty journal does **not** prove no
  mutation. Record a GUI action as completed/excluded, or as unknown when evidence is
  incomplete; never infer a mutation from a complaint or model prose.
- A blocked `outcome_unknown` operation stays preserved. Reconcile it; never clear,
  edit, retry, or re-key it.

## Sustainable Review Workflow

To maintain low idle overhead, resource bounds, and service reliability:
1. **Target Selection**:
   - Call `teacher_courses` to find the course ID.
   - Call `teacher_assignments` to find the assignment ID.
   - Call `teacher_submissions` to list student states and identify the target student ID.
   - Call `teacher_submission` to inspect the chosen student's current submission state, grade, and attached files.
   - Never fan out across multiple courses or fetch every student's full detail in parallel.
2. **Bounded Source Preparation**:
   - Use `prepare_review` with explicit `teacherAttachmentIds` and `studentAttachmentIds`.
   - Bounded limit: at most 10 files total per call.
   - Poll durable `operationId` with `waitSeconds: 25` (long-polling default).
   - Read verbatim teacher instructions and review inline or extracted units.
3. **Visual & Format Verification**:
   - For PDFs, Google Docs/Slides exports, and photo submissions: inspect actual rendered page images.
   - For spreadsheets (XLSX/Sheets): evaluate cell formulas independently from cached values.
   - For code submissions: review verbatim source code statically; never execute untrusted scripts or install dependencies.
   - For student websites or external URLs: navigate in a fresh isolated browser context outside the teacher's Google profile.
   - For PPTX/DOCX: text and embedded media are not rendered slides/pages. Layout-sensitive criteria require a full PDF/rendered document; a single Quick Look thumbnail is not full evidence.
   - Audio, video, archives and legacy `.doc/.xls/.ppt` have no automatic assessment route: retain the original, report the gap and do not grade them as empty.
   - Downloaded bytes, extracted text, embedded media or `complete:true` never prove correctness. Inspect every rubric-relevant source and state uncertainty before proposing a grade.
4. **Proposing Feedback (Local Only)**:
   - **Automatic comment posting is OFF**: No comment API exists in Classroom MCP.
   - Present proposed feedback clearly in the chat conversation for the teacher.
   - Include specific references: assignment instructions, file names, page numbers, formula cells, or line numbers.
   - Clearly state any unverified criteria, inaccessible links, or illegible handwriting.
5. **Grading & Returning Protocol**:
   - **Grade Saving (`teacher_set_grade`)**:
     * Authorized either by an upfront bounded grading task or explicit user confirmation.
     * Requires fresh `expectedGrade`, `expectedState`, and complete `expectedAttachmentIds` from a fresh `teacher_submission`.
     * Saves a draft numerical grade in Classroom. Does NOT notify the student.
   - **Work Return (`teacher_return_work`)**:
     * Requires separate, explicit teacher authorization.
     * Officially returns the submission and notifies the student.
