export interface BrazilianCity {
  name: string;
  state: string;
  latitude: number;
  longitude: number;
}

export const BRAZILIAN_CITIES: BrazilianCity[] = [
  { name: 'São Paulo', state: 'SP', latitude: -23.5505, longitude: -46.6333 },
  { name: 'Rio de Janeiro', state: 'RJ', latitude: -22.9068, longitude: -43.1729 },
  { name: 'Brasília', state: 'DF', latitude: -15.7939, longitude: -47.8828 },
  { name: 'Belo Horizonte', state: 'MG', latitude: -19.9167, longitude: -43.9345 },
  { name: 'Curitiba', state: 'PR', latitude: -25.4284, longitude: -49.2733 },
  { name: 'Porto Alegre', state: 'RS', latitude: -30.0346, longitude: -51.2177 },
  { name: 'Salvador', state: 'BA', latitude: -12.9714, longitude: -38.5014 },
  { name: 'Recife', state: 'PE', latitude: -8.0578, longitude: -34.8829 },
  { name: 'Fortaleza', state: 'CE', latitude: -3.7172, longitude: -38.5433 },
  { name: 'Manaus', state: 'AM', latitude: -3.1190, longitude: -60.0217 },
  { name: 'Belém', state: 'PA', latitude: -1.4558, longitude: -48.4902 },
  { name: 'Goiânia', state: 'GO', latitude: -16.6869, longitude: -49.2648 },
  { name: 'Guarulhos', state: 'SP', latitude: -23.4543, longitude: -46.5337 },
  { name: 'Campinas', state: 'SP', latitude: -22.9099, longitude: -47.0626 },
  { name: 'São Bernardo do Campo', state: 'SP', latitude: -23.6914, longitude: -46.5650 },
  { name: 'Santo André', state: 'SP', latitude: -23.6534, longitude: -46.5278 },
  { name: 'Santos', state: 'SP', latitude: -23.9608, longitude: -46.3337 },
  { name: 'Niterói', state: 'RJ', latitude: -22.8859, longitude: -43.1155 },
  { name: 'Florianópolis', state: 'SC', latitude: -27.5954, longitude: -48.5480 },
  { name: 'Vitória', state: 'ES', latitude: -20.3155, longitude: -40.3128 },
  { name: 'Campo Grande', state: 'MS', latitude: -20.4697, longitude: -54.6201 },
  { name: 'Cuiabá', state: 'MT', latitude: -15.6014, longitude: -56.0979 },
  { name: 'João Pessoa', state: 'PB', latitude: -7.1150, longitude: -34.8610 },
  { name: 'Maceió', state: 'AL', latitude: -9.6658, longitude: -35.7350 },
  { name: 'Natal', state: 'RN', latitude: -5.7945, longitude: -35.2110 },
  { name: 'Aracaju', state: 'SE', latitude: -10.9472, longitude: -37.0731 },
  { name: 'Teresina', state: 'PI', latitude: -5.0892, longitude: -42.8016 },
  { name: 'São Luís', state: 'MA', latitude: -2.5307, longitude: -44.3068 },
  { name: 'Palmas', state: 'TO', latitude: -10.2491, longitude: -48.3243 },
  { name: 'Porto Velho', state: 'RO', latitude: -8.7619, longitude: -63.9039 },
  { name: 'Rio Branco', state: 'AC', latitude: -9.9740, longitude: -67.8243 },
  { name: 'Boa Vista', state: 'RR', latitude: 2.8235, longitude: -60.6758 },
  { name: 'Macapá', state: 'AP', latitude: 0.0356, longitude: -51.0705 },
];

export const normalizeLocationText = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

const haversineDistanceKm = (
  latitudeA: number,
  longitudeA: number,
  latitudeB: number,
  longitudeB: number,
) => {
  const earthRadiusKm = 6371;
  const latitudeDelta = toRadians(latitudeB - latitudeA);
  const longitudeDelta = toRadians(longitudeB - longitudeA);
  const startLatitude = toRadians(latitudeA);
  const endLatitude = toRadians(latitudeB);

  const value =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(startLatitude) *
      Math.cos(endLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;

  return 2 * earthRadiusKm * Math.asin(Math.sqrt(value));
};

export const findNearestBrazilianCity = (
  latitude: number,
  longitude: number,
): BrazilianCity =>
  BRAZILIAN_CITIES.reduce((nearest, city) => {
    const nearestDistance = haversineDistanceKm(
      latitude,
      longitude,
      nearest.latitude,
      nearest.longitude,
    );
    const cityDistance = haversineDistanceKm(
      latitude,
      longitude,
      city.latitude,
      city.longitude,
    );

    return cityDistance < nearestDistance ? city : nearest;
  }, BRAZILIAN_CITIES[0]);
