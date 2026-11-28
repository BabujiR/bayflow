# Build context: ./backend   (docker build -f notification-service/Dockerfile backend)

FROM maven:3.9-eclipse-temurin-25 AS build
WORKDIR /workspace
COPY . .
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B -ntp -pl notification-service -am -Dmaven.test.skip=true package
# The jar split into layers: libraries (which rarely change) apart from our code, so a code change
# rebuilds and ships only the small application layer.
RUN cp notification-service/target/notification-service.jar app.jar \
    && java -Djarmode=tools -jar app.jar extract --layers --destination extracted

FROM eclipse-temurin:25-jre-alpine
# Security fixes for Alpine packages released since the base image was built (see APK_REFRESH
# in .github/workflows/cd.yml: a new value each run, so the build cache never keeps old packages).
ARG APK_REFRESH=0
RUN echo "packages refreshed: ${APK_REFRESH}" && apk upgrade --no-cache
RUN addgroup -S bayflow && adduser -S -G bayflow bayflow
WORKDIR /app
COPY --from=build /workspace/extracted/dependencies/ ./
COPY --from=build /workspace/extracted/spring-boot-loader/ ./
COPY --from=build /workspace/extracted/snapshot-dependencies/ ./
COPY --from=build /workspace/extracted/application/ ./
# Memory in a container (mem_limit): 60 % for the heap leaves room for class metadata, compiled
# code and thread stacks; compact object headers (Java 25) make every object smaller; the serial
# collector suits small heaps sharing a few CPUs (and is fixed here so the AOT cache below matches).
# A JVM out of memory exits so Docker restarts it, instead of limping on. To change them, set
# JAVA_TOOL_OPTIONS on the container (it replaces this whole list).
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=60 -XX:MaxMetaspaceSize=192m -XX:+UseCompactObjectHeaders -XX:+UseSerialGC -XX:+ExitOnOutOfMemoryError"
# AOT cache (Java 25, JEP 514/515): a training run starts the application context once, without a
# database (no migrations, no schema check), and exits; the classes it loaded and linked, and its
# method profiles, are saved in app.aot for every later start. If training fails the image still
# builds and the service starts as before (the JVM ignores a missing or unusable cache).
RUN java -XX:AOTCacheOutput=app.aot -Dspring.context.exit=onRefresh \
        -Dspring.flyway.enabled=false -Dspring.jpa.hibernate.ddl-auto=none \
        -Dspring.jpa.database-platform=org.hibernate.dialect.PostgreSQLDialect \
        -Dspring.jpa.properties.hibernate.boot.allow_jdbc_metadata_access=false \
        -jar app.jar \
    || echo "AOT cache training failed: the service will start without it"
USER bayflow
EXPOSE 8084
HEALTHCHECK --interval=10s --timeout=3s --start-period=40s --retries=5 \
    CMD wget -qO- http://localhost:8084/actuator/health/readiness || exit 1
ENTRYPOINT ["java", "-XX:AOTCache=app.aot", "-jar", "app.jar"]
