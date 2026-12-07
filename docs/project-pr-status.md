# Move pull requests and linked issues on a Project

| When this happens | Pull request status |
| --- | --- |
| A PR opens or reopens, including as a draft | In progress |
| The author marks it ready for review or requests a reviewer | In review |
| A reviewer requests changes, or the author converts it to draft | In progress |
| The PR is approved or enters the merge queue | In review through the queue's checks |

For a PR opened outside draft mode, requesting a reviewer moves the card from **In progress** to **In review**. For submitted reviews, the workflow follows GitHub's review decision. When there’s no definitive decision, it uses the latest approvals and change requests from reviewers with write access. An outstanding change request takes precedence. Comment-only reviews leave the card where it is. The Project’s built-in merged-PR workflow can handle **Done**.

When the PR opens, the workflow moves each open linked issue to **Selected for development**. Link issues with a closing keyword such as `Closes #123` or through the PR’s **Development** sidebar. An ordinary mention like `See #123` leaves the issue alone. GitHub can add a sidebar link without sending a PR event. The next PR edit or lifecycle transition picks it up and preserves issues already in **In progress**, **In review**, or **Done**.

## Enable it in a repository

1. Choose the board in the repository’s **Projects → Link a project** picker. If the repository already links to one open organization Project, this step is complete. LeanLib already links to **lean-lib project management**.
2. Give the repository access to the organization Actions secret `PROJECTS_TOKEN`. Set it up once and share it with participating repositories. It needs organization **Projects: Read and write**, plus **Pull requests: Read** and **Issues: Read** on the relevant repositories. GitHub’s default Actions token is scoped to a repository.
3. From **Actions → New workflow**, add **Project PR status** and **Project PR review signal** to the default branch. Both work as supplied with the status names above. The signal lets fork PRs report reviews without receiving the board credential. The central updater reads GitHub metadata and applies the moves.

If several boards are linked, the workflow uses the one that already contains the PR. If none are linked, a single existing PR card on an open organization board also identifies the destination. When the choice is still ambiguous, the workflow reports it before writing. To select one board for every PR in that repository, set the optional `with.project_number` on the updater call.

For boards with different column names, the same call accepts `status_selected_for_development`, `status_in_progress`, and `status_in_review`. All three refer to options in the board’s `Status` field.

[GitHub’s guide to linking a Project to a repository](https://docs.github.com/en/issues/planning-and-tracking-with-projects/managing-your-project/adding-your-project-to-a-repository) · [GitHub’s guide to Projects and Actions credentials](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/automating-projects-using-actions)
