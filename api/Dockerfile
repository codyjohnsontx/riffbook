# Build from the repository root: docker build -f api/Dockerfile .
FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props ./
COPY api/src/Riffbook.Api/ api/src/Riffbook.Api/
RUN dotnet publish api/src/Riffbook.Api -c Release -o /app -p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:11.0
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
# TabReader starts this same dotnet and Riffbook.Api.dll again to read an uploaded file.
ENTRYPOINT ["dotnet", "Riffbook.Api.dll"]
