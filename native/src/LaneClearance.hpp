#pragma once
namespace tokyo {
struct Route;
struct City;
struct VehicleBody;
void fitLaneClearance(const City& city, Route& route, VehicleBody body);
bool clearDeparture(const City& city, Route route, VehicleBody body);
} // namespace tokyo
