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

1. Open **Settings → Secrets and variables → Actions** in the repository. Set the variable `PROJECT_NUMBER` to the number at the end of the organization Project's URL. For LeanLib, use `3`.
2. Provide an Actions secret named `PROJECTS_TOKEN`. For example, use an organization-approved fine-grained token with organization **Projects: Read and write** and repository **Pull requests: Read** and **Issues: Read** for the participating repositories. An organization secret can be shared with selected repositories.
3. Open **Actions → New workflow** and add both organization templates to the repository's default branch. **Project PR status** updates the board. **Project PR review signal** lets the updater respond to reviews, including reviews on fork PRs. Keep the signal workflow's name so the updater can recognize it.

The board needs a single-select field named `Status` with the three options above. For different option names, set `status_selected_for_development`, `status_in_progress`, and `status_in_review` as needed in both reusable workflow calls in the status template.

The templates call the central workflow at `@main` to receive updates. To adopt updates on your own schedule, replace both references with the same reviewed commit SHA. The review signal runs without credentials. The updater uses GitHub metadata and does not run code from the PR.
