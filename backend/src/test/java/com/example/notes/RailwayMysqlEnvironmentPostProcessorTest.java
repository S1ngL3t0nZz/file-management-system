package com.example.notes;

import static org.assertj.core.api.Assertions.assertThat;

import com.example.notes.config.RailwayMysqlEnvironmentPostProcessor;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.mock.env.MockEnvironment;

class RailwayMysqlEnvironmentPostProcessorTest {

    private final RailwayMysqlEnvironmentPostProcessor processor = new RailwayMysqlEnvironmentPostProcessor();
    private final SpringApplication application = new SpringApplication(NotesApplication.class);

    @Test
    void noOpWhenMysqlEnvVarsAbsent() {
        MockEnvironment env = new MockEnvironment();

        processor.postProcessEnvironment(env, application);

        assertThat(env.getPropertySources().contains("railwayMysqlFallback")).isFalse();
        assertThat(env.getProperty("SPRING_DATASOURCE_URL")).isNull();
    }

    @Test
    void mapsRailwayMysqlHostVariablesWhenDatasourceUrlNotExplicit() {
        MockEnvironment env = new MockEnvironment()
                .withProperty("MYSQLHOST", "mysql.railway.internal")
                .withProperty("MYSQLPORT", "3307")
                .withProperty("MYSQLDATABASE", "notesdb")
                .withProperty("MYSQLUSER", "admin")
                .withProperty("MYSQLPASSWORD", "secret");

        processor.postProcessEnvironment(env, application);

        assertThat(env.getProperty("SPRING_DATASOURCE_URL"))
                .isEqualTo("jdbc:mysql://mysql.railway.internal:3307/notesdb?createDatabaseIfNotExist=true&allowPublicKeyRetrieval=true&sslMode=PREFERRED");
        assertThat(env.getProperty("SPRING_DATASOURCE_USERNAME")).isEqualTo("admin");
        assertThat(env.getProperty("SPRING_DATASOURCE_PASSWORD")).isEqualTo("secret");
        assertThat(env.getProperty("spring.datasource.driver-class-name")).isEqualTo("com.mysql.cj.jdbc.Driver");
        assertThat(env.getProperty("H2_CONSOLE_ENABLED")).isEqualTo("false");
    }

    @Test
    void defaultsPortAndDatabaseWhenOmitted() {
        MockEnvironment env = new MockEnvironment()
                .withProperty("MYSQLHOST", "db.internal");

        processor.postProcessEnvironment(env, application);

        assertThat(env.getProperty("SPRING_DATASOURCE_URL"))
                .isEqualTo("jdbc:mysql://db.internal:3306/railway?createDatabaseIfNotExist=true&allowPublicKeyRetrieval=true&sslMode=PREFERRED");
    }

    @Test
    void parsesMysqlUrlFallbackWhenMysqlHostAbsent() {
        MockEnvironment env = new MockEnvironment()
                .withProperty("MYSQL_URL", "mysql://root:p%40ss@containers.railway.app:6543/railway");

        processor.postProcessEnvironment(env, application);

        assertThat(env.getProperty("SPRING_DATASOURCE_URL"))
                .isEqualTo("jdbc:mysql://containers.railway.app:6543/railway?createDatabaseIfNotExist=true&allowPublicKeyRetrieval=true&sslMode=PREFERRED");
        assertThat(env.getProperty("SPRING_DATASOURCE_USERNAME")).isEqualTo("root");
        assertThat(env.getProperty("SPRING_DATASOURCE_PASSWORD")).isEqualTo("p@ss");
    }

    @Test
    void preservesExplicitSpringDatasourceUrlPrecedence() {
        MockEnvironment env = new MockEnvironment()
                .withProperty("SPRING_DATASOURCE_URL", "jdbc:h2:file:./custom/db")
                .withProperty("MYSQLHOST", "mysql.railway.internal");

        processor.postProcessEnvironment(env, application);

        assertThat(env.getPropertySources().contains("railwayMysqlFallback")).isFalse();
        assertThat(env.getProperty("SPRING_DATASOURCE_URL")).isEqualTo("jdbc:h2:file:./custom/db");
    }

    @Test
    void skipsMappingWhenInMemoryTestH2UrlIsActive() {
        MockEnvironment env = new MockEnvironment()
                .withProperty("spring.datasource.url", "jdbc:h2:mem:notes_test_db;DB_CLOSE_DELAY=-1")
                .withProperty("MYSQLHOST", "mysql.railway.internal");

        processor.postProcessEnvironment(env, application);

        assertThat(env.getPropertySources().contains("railwayMysqlFallback")).isFalse();
    }
}
