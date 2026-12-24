using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

// The real API with its own empty database. People: 1 and 5 are managers, 2 and 3 ordinary users, 4 the admin.
// Everyone is paid £20 an hour and works Monday to Friday, 7.5 hours a day. Person 2 leads project 1.
public class TestApi : WebApplicationFactory<Program>
{
    public const int Manager = 1, Worker = 2, Colleague = 3, Admin = 4, OtherManager = 5;
    readonly SqliteConnection _db = new("DataSource=:memory:");

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        _db.Open();
        builder.UseSetting("Jwt:Key", new string('k', 64));
        builder.UseSetting("Jwt:Issuer", "tests");
        builder.UseSetting("Jwt:Audience", "tests");
        builder.UseSetting("ConnectionStrings:DefaultConnection", "Server=none");
        builder.ConfigureTestServices(services =>
        {
            foreach (var s in services.Where(s => s.ServiceType == typeof(IHostedService) && s.ImplementationType?.Assembly == typeof(AppDbContext).Assembly
                                               || s.ServiceType.FullName!.Contains("DbContextOptions")).ToList())
                services.Remove(s);
            services.AddDbContext<AppDbContext>(o => o.UseSqlite(_db));
            services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, SignedInAs>("Test", _ => { });
            services.PostConfigure<AuthenticationOptions>(o => { o.DefaultAuthenticateScheme = "Test"; o.DefaultChallengeScheme = "Test"; });
        });
    }

    public TestApi()
    {
        Db(db =>
        {
            // Some tables are mapped twice, so the script repeats them
            foreach (var sql in db.Database.GenerateCreateScript().ReplaceLineEndings("\n").Split(";\n\n"))
                try { db.Database.ExecuteSqlRaw(sql.Replace("{", "{{").Replace("}", "}}")); }
                catch (SqliteException e) when (e.Message.Contains("already exists")) { }
            db.Database.ExecuteSqlRaw("DROP TABLE IF EXISTS Departments");
            db.Database.ExecuteSqlRaw("CREATE TABLE Departments(DepartmentId INTEGER PRIMARY KEY, DepartmentName TEXT NOT NULL, IsActive INTEGER NOT NULL)");
            db.Roles.AddRange(new Role { RoleId = 1, RoleName = "Admin" }, new Role { RoleId = 2, RoleName = "Manager" }, new Role { RoleId = 3, RoleName = "User" });
            foreach (var (id, role) in new[] { (Manager, 2), (Worker, 3), (Colleague, 3), (Admin, 1), (OtherManager, 2) })
            {
                db.Users.Add(new User { UserId = id, Username = "u" + id, FullName = "Person " + id, Email = "x", IsActive = true, HourlyRate = 20, PasswordHash = "old-plain-text" });
                db.UserRoles.Add(new UserRole { UserId = id, RoleId = role });
            }
            db.Projects.Add(new Project { ProjectId = 1, ProjectName = "Oven", ProjectManagerUserId = Worker, IsActive = true, Status = "Active", InternalOrderNumber = "700100" });
            return db.SaveChanges();
        });
    }

    public T Db<T>(Func<AppDbContext, T> use)
    {
        using var scope = Services.CreateScope();
        return use(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    HttpClient As(int user)
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add("X-User", user.ToString());
        return client;
    }

    public async Task<(int Status, JsonElement Body)> Post(int user, string address, object body) =>
        await Read(await As(user).PostAsync(address, body as HttpContent ?? JsonContent.Create(body)));

    public async Task<JsonElement> Get(int user, string address)
    {
        var (status, body) = await Read(await As(user).GetAsync(address));
        Assert.True(status == 200, $"{address}: {status} {body}");
        return body;
    }

    static async Task<(int, JsonElement)> Read(HttpResponseMessage response) =>
        ((int)response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement);

    class SignedInAs(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory log, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, log, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var id = Request.Headers["X-User"].ToString();
            var person = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, id)], "Test"));   // roles come from the database (AccessGuard)
            return Task.FromResult(id == "" ? AuthenticateResult.NoResult() : AuthenticateResult.Success(new AuthenticationTicket(person, "Test")));
        }
    }
}
