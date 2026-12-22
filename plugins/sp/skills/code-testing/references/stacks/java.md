---
name: stacks/java
description: JVM testing and project-configured coverage mechanics for Maven or Gradle projects.
---

# Stack adapter — Java/JVM

Use the [unit-testing spine](../unit-testing.md) and [test-output discipline](../test-output-discipline.md).
Resolve the module owning the target through the project's `pom.xml` or Gradle build/settings files.
Retain the existing Java version, profiles, test frameworks, and build wrapper.

## Test and coverage commands

- Use the configured project test action when available. For Maven, use the project's wrapper
  (`./mvnw test`) or its installed `mvn test`. For Gradle, use its wrapper (`./gradlew test`) or
  the documented equivalent. In multi-module projects, scope the command to the owning module.
- For iteration, use the build's existing test filter. Maven Surefire and Gradle have distinct
  test selectors; verify the available filter with the project's plugin configuration and help.
  Integration-test phases and tasks may differ from the unit-test command.
- Measure coverage through the project's configured report task, such as an existing JaCoCo
  integration. Inspect its configured HTML/XML report and record line or branch coverage accurately.
  If coverage is unavailable, report the test results and the missing coverage evidence without
  adding a build plugin, dependency, or unrequested configuration change.

## Test conventions

- Follow existing `src/test/java`, language-specific test roots, and integration-test layout.
  Use the installed JUnit/TestNG version and project fixture conventions.
- Assert externally observed behavior including exceptions, boundary validation, state changes,
  serialization, and transactional outcomes as applicable.
- Use existing mocks at true process/service boundaries and avoid brittle assertions of internal
  call counts where the public result is sufficient.

Run the narrow test while iterating, then the project's declared final gate. Preserve configured
profiles and integration tasks, and report any skipped test or coverage scope explicitly.
