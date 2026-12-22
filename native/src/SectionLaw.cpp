#include "SectionLaw.hpp"

namespace tokyo {
bool NoCrossingLaw::step(const Graph& graph, const SectionSample& s) {
    if (s.jumped)
        onLeft.reset();
    const auto& m = s.road;
    const Road* road = m ? &graph.roads[size_t(m.step.edge)] : nullptr;
    const int chain = road ? graph.chainOf(m.step.edge).chain : -1;
    if (road) {
        // Against the road's own direction, as the Web build's align is against the segment's.
        const float align = dot(s.facing, road->direction());
        const bool twoWay = road->forward > 0 && road->backward > 0;
        // m.side is left of the located step; the car goes along that step or against it.
        const float travel = dot(s.facing, road->direction(m.step.sign));
        const bool leftOfTravel = m.side * travel > 0;
        const bool isOnLeftHalf = twoWay && std::abs(align) > law::noCrossingAlign &&
                                  s.kmh > law::noCrossingMinKmh && leftOfTravel &&
                                  road->inForce(rules::noVehicleCrossingCode, s.at);
        if (isOnLeftHalf)
            onLeft = LeftHalf{chain, graph.chainWay(m.step.edge, align > 0 ? 1 : -1), s.seconds};
    }
    if (!onLeft)
        return false;
    const bool isStale = s.seconds - onLeft->at > law::noCrossingWindowMs / 1000;
    const bool isOnOtherStreet = road && chain != onLeft->chain;
    if (isStale || isOnOtherStreet) {
        onLeft.reset();
        return false;
    }
    const auto at = graph.onChain(onLeft->chain, s.p);
    if (!at) {
        onLeft.reset();
        return false;
    }
    const float rightOfCentre = -at->side * float(onLeft->way);
    const float length = graph.chainSpans[size_t(onLeft->chain)].length;
    const float fromEnds = std::min(at->along, length - at->along);
    const bool isOffRight = rightOfCentre > at->width * .5f + law::noCrossingOffRoadM;
    if (!isOffRight || fromEnds <= law::noCrossingJunctionM)
        return false;
    onLeft.reset();
    return true;
}

bool HornLaw::step(const Graph& graph, const SectionSample& s) {
    if (s.jumped)
        entry.reset();
    const auto& m = s.road;
    const Road* road = m ? &graph.roads[size_t(m.step.edge)] : nullptr;
    const int chain = road ? graph.chainOf(m.step.edge).chain : -1;
    const float align = road ? dot(s.facing, road->direction()) : 0.f;
    const bool isHornPlace = road && std::abs(align) > law::hornAlign && road->inForce(rules::hornCode, s.at);
    const bool isNearHornPlace =
        road && nearSectionStart(graph, m.step.edge, s.p, rules::hornCode, s.at, law::hornApproachM);
    if (isHornPlace || isNearHornPlace)
        requiredUntil = s.seconds + law::hornAfterMs / 1000;
    if (rebind) {
        rebind = false;
        if (entry && isHornPlace)
            entry->chain = chain;
    }
    bool booked = false;
    const bool hasLeft = entry && (!road || chain != entry->chain);
    if (hasLeft) {
        if (entry->travelled >= law::hornMinM)
            booked |= judge(s);
        entry.reset();
    }
    const bool enters = !entry && isHornPlace && s.kmh > law::hornMinKmh;
    if (enters)
        entry = Entry{chain, s.seconds, 0, s.p, false};
    if (!entry)
        return booked;
    entry->travelled += distance(s.p, entry->last);
    entry->last = s.p;
    if (entry->travelled >= law::hornJudgeM)
        booked |= judge(s);
    return booked;
}

bool HornLaw::judge(const SectionSample& s) {
    if (!entry || entry->judged)
        return false;
    entry->judged = true;
    const bool sounded = s.hornAt >= entry->at - law::hornBeforeMs / 1000;
    return !sounded;
}

bool nearSectionStart(const Graph& graph, int edge, Point p, int code, RuleClock at, float reach) {
    const int chain = graph.chainOf(edge).chain;
    const bool known = chain >= 0 && size_t(chain) < graph.chainSpans.size();
    if (!known)
        return false;
    const auto& span = graph.chainSpans[size_t(chain)];
    for (const int node : {span.first, span.last}) {
        const bool near = node >= 0 && distance(p, graph.nodes[size_t(node)].p) <= reach;
        if (!near)
            continue;
        for (const auto out : graph.nodes[size_t(node)].out) {
            const bool other = graph.chainOf(out.edge).chain != chain;
            if (other && graph.roads[size_t(out.edge)].inForce(code, at))
                return true;
        }
    }
    return false;
}
} // namespace tokyo
