package com.example.notes.config;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.util.StringUtils;

public class RailwayMysqlEnvironmentPostProcessor implements EnvironmentPostProcessor, Ordered {

    private static final String SOURCE_NAME = "railwayMysqlFallback";

    @Override
    public int getOrder() {
        return Ordered.LOWEST_PRECEDENCE;
    }

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
        if (StringUtils.hasText(environment.getProperty("SPRING_DATASOURCE_URL"))) {
            return;
        }
        String activeUrl = environment.getProperty("spring.datasource.url");
        if (StringUtils.hasText(activeUrl) && activeUrl.startsWith("jdbc:h2:mem:")) {
            return;
        }

        MysqlCoords coords = resolveCoords(environment);
        if (coords == null) {
            return;
        }

        String jdbcUrl = String.format(
                "jdbc:mysql://%s:%s/%s?createDatabaseIfNotExist=true&allowPublicKeyRetrieval=true&sslMode=PREFERRED",
                coords.host(), coords.port(), coords.database());

        Map<String, Object> fallback = new LinkedHashMap<>();
        fallback.put("SPRING_DATASOURCE_URL", jdbcUrl);
        if (!StringUtils.hasText(environment.getProperty("SPRING_DATASOURCE_USERNAME"))
                && StringUtils.hasText(coords.user())) {
            fallback.put("SPRING_DATASOURCE_USERNAME", coords.user());
        }
        if (environment.getProperty("SPRING_DATASOURCE_PASSWORD") == null && coords.password() != null) {
            fallback.put("SPRING_DATASOURCE_PASSWORD", coords.password());
        }
        if (!StringUtils.hasText(environment.getProperty("spring.datasource.driver-class-name"))) {
            fallback.put("spring.datasource.driver-class-name", "com.mysql.cj.jdbc.Driver");
        }
        if (!StringUtils.hasText(environment.getProperty("H2_CONSOLE_ENABLED"))) {
            fallback.put("H2_CONSOLE_ENABLED", "false");
        }

        environment.getPropertySources().addLast(new MapPropertySource(SOURCE_NAME, fallback));
    }

    private MysqlCoords resolveCoords(ConfigurableEnvironment env) {
        String host = env.getProperty("MYSQLHOST");
        if (StringUtils.hasText(host)) {
            String port = env.getProperty("MYSQLPORT");
            String db = env.getProperty("MYSQLDATABASE");
            return new MysqlCoords(
                    host.trim(),
                    StringUtils.hasText(port) ? port.trim() : "3306",
                    StringUtils.hasText(db) ? db.trim() : "railway",
                    env.getProperty("MYSQLUSER"),
                    env.getProperty("MYSQLPASSWORD"));
        }

        String rawUrl = env.getProperty("MYSQL_URL");
        if (!StringUtils.hasText(rawUrl)) {
            return null;
        }
        try {
            URI parsed = URI.create(rawUrl.trim());
            if (!StringUtils.hasText(parsed.getHost())) {
                return null;
            }
            String port = parsed.getPort() > 0 ? String.valueOf(parsed.getPort()) : "3306";
            String path = parsed.getPath();
            String db = (path != null && path.length() > 1) ? path.substring(1) : "railway";
            String user = null;
            String password = null;
            String userInfo = parsed.getRawUserInfo();
            if (StringUtils.hasText(userInfo)) {
                int colon = userInfo.indexOf(':');
                if (colon >= 0) {
                    user = decode(userInfo.substring(0, colon));
                    password = decode(userInfo.substring(colon + 1));
                } else {
                    user = decode(userInfo);
                }
            }
            return new MysqlCoords(parsed.getHost(), port, db, user, password);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private String decode(String value) {
        return URLDecoder.decode(value, StandardCharsets.UTF_8);
    }

    private record MysqlCoords(String host, String port, String database, String user, String password) {
    }
}
