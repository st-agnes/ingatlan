using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public static class CommercialAttributes
{
    public static readonly string[] Types = ["Utcai bejáratos", "Üzletházon belüli", "Udvarban található", "Egyéb"];
    public const string PropertyConstraint = "CK_Properties_CommercialAttributes";
    public const string SearchConstraint = "CK_SearchRequests_CommercialAttributes";
    public static bool IsCommercial(string? type) => Rules.Normalize(type ?? "") == "UZLETHELYISEG";
    public static bool UsesRooms(string? type) => !IsCommercial(type) && !LandAttributes.IsLand(type);
    public static string PropertySql => "BINARY `CommercialType` IN (" + string.Join(',', new[] { "" }.Concat(Types).Select(value => "BINARY '" + value + "'")) + ")"
        + " AND (`Type` COLLATE utf8mb4_general_ci='Üzlethelyiség' OR `CommercialType`='')"
        + " AND (`Type` COLLATE utf8mb4_general_ci<>'Üzlethelyiség' OR (`Rooms`=0 AND `WholeRooms` IS NULL AND `HalfRooms` IS NULL))";
    public static string SearchSql
    {
        get
        {
            var schema = JsonSerializer.Serialize(new { type = "array", items = new { type = "string", @enum = Types }, uniqueItems = true },
                new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
            return "`CommercialTypesJson` IS NOT NULL AND JSON_VALID(`CommercialTypesJson`) AND JSON_SCHEMA_VALID('" + schema + "',`CommercialTypesJson`)"
                + " AND (`Type` COLLATE utf8mb4_general_ci='Üzlethelyiség' OR JSON_LENGTH(`CommercialTypesJson`)=0)"
                + " AND (`Type` COLLATE utf8mb4_general_ci<>'Üzlethelyiség' OR (`MinRooms` IS NULL AND `MaxRooms` IS NULL))";
        }
    }
    public static void Apply(Property property, PropertyInput input)
    {
        property.CommercialType = IsCommercial(property.Type) ? PropertyAttributes.Choice(input.CommercialType, Types, "üzlethelyiség típusa") : "";
        Normalize(property);
    }
    public static void Apply(SearchRequest search, SearchInput input)
    {
        search.CommercialTypesJson = IsCommercial(search.Type) ? JsonSerializer.Serialize(PropertyAttributes.Selections(input.CommercialTypes, Types, "üzlethelyiség típusa")) : "[]";
        Normalize(search);
    }
    public static void Normalize(Property property)
    {
        if (!IsCommercial(property.Type)) { property.CommercialType = ""; return; }
        property.CommercialType = PropertyAttributes.Choice(property.CommercialType, Types, "üzlethelyiség típusa");
        property.Rooms = 0; property.WholeRooms = property.HalfRooms = null;
    }
    public static void Normalize(SearchRequest search)
    {
        if (!IsCommercial(search.Type)) { search.CommercialTypesJson = "[]"; return; }
        search.CommercialTypesJson = JsonSerializer.Serialize(PropertyAttributes.Selections(Dto.Strings(search.CommercialTypesJson), Types, "üzlethelyiség típusa"));
        search.MinRooms = search.MaxRooms = null;
    }
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<Property>().Property(property => property.CommercialType).HasMaxLength(100).HasDefaultValue("");
        builder.Entity<SearchRequest>().Property(search => search.CommercialTypesJson).HasColumnType("longtext").IsRequired();
        builder.Entity<Property>().ToTable(table => table.HasCheckConstraint(PropertyConstraint, PropertySql));
        builder.Entity<SearchRequest>().ToTable(table => table.HasCheckConstraint(SearchConstraint, SearchSql));
    }
}
