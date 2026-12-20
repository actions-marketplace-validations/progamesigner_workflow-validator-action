# Workflow Validator

Validate GitHub Actions workflows with GitHub's [`@actions/languageservice`](https://github.com/actions/languageservices/tree/main/languageservice). Report diagnostics as file and line annotations, and fail the step when validation finds errors.

The validator reads the checked-out repository, including local reusable workflows. Validation needs no token or network access and does not execute workflow commands.

## Usage

After the initial `v1.0.0` release, add these steps to an existing checks job:

```yaml
steps:
- uses: actions/checkout@v7
  with:
    persist-credentials: false
- uses: progamesigner/workflow-validator-action@v1.0.0
```

If the job already checks out the repository, add only the validator step. Give the job `contents: read` permission for checkout.

The validator itself requires no token or additional permissions. GitHub still needs network access to download actions and check out the repository.

The version tags above are readable examples. For an immutable reference, replace each tag with the full commit SHA from its release. See GitHub's [guidance on using third-party actions](https://docs.github.com/en/actions/reference/security/secure-use#using-third-party-actions).

This JavaScript action runs on Node.js 24 using the runner's bundled runtime. You do not need `actions/setup-node`. Self-hosted runners must support the Node.js 24 action runtime.

## What it checks

The action validates every `.yml` and `.yaml` file directly inside `.github/workflows/`, in a sorted, deduplicated list. It fails if it finds no workflow files.

The bundled language service checks workflow structure, expression syntax, and context references. Local reusable workflow references, such as `./.github/workflows/build.yaml`, are resolved from the checkout. File access stays inside the workspace, including when resolving symlinks.

Errors and warnings produce annotations with file and line locations. Errors always fail the step. Warnings fail the step only when `fail-on-warnings` is `true`:

```yaml
- uses: progamesigner/workflow-validator-action@v1.0.0
  with:
    fail-on-warnings: 'true'
```

## Input and outputs

| Input | Default | Description |
| --- | --- | --- |
| `fail-on-warnings` | `'false'` | Fail the step when validation reports warnings as well as errors. |

| Output | Description |
| --- | --- |
| `files-checked` | Number of workflow files validated. |
| `errors` | Number of error diagnostics. |
| `warnings` | Number of warning diagnostics. |

## Limitations

- Validation is static and depends on the bundled language service version. Passing validation does not guarantee that a workflow will run successfully on GitHub.
- Remote actions and reusable workflows are not fetched. Their existence, metadata, inputs, secrets, and outputs cannot be checked against the remote files.
- Repository settings and live values, such as configured secrets, variables, environments, and available runner labels, are not queried.
- Shell scripts, action implementation code, and runtime expression values are not evaluated. Use other tools for shell linting and security analysis.
- Only files directly inside `.github/workflows/` are selected. Files in nested directories and action metadata files are outside this action's scope.

## License

[MIT](LICENSE). Bundled dependency licenses are in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES). Maintained by progamesigner; this action is not affiliated with or endorsed by GitHub.
