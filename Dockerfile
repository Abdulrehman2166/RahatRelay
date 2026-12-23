FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN mvn -q package -DskipTests && mvn -q dependency:copy-dependencies -DincludeScope=runtime -DoutputDirectory=target/lib

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/target/classes ./classes
COPY --from=build /app/target/lib ./lib
ENV PORT=8080
ENV HOST=0.0.0.0
ENV DB_PATH=/data/rahatrelay.db
RUN mkdir -p /data
EXPOSE 8080
CMD ["sh", "-c", "exec java -cp \"/app/classes:/app/lib/*\" com.rahatrelay.web.Main ${PORT}"]
