import { Component, OnInit, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Producto, CategoriaProducto, UnidadMedida, PedidoObservacion } from '../../Modelos/producto.modelo';
import { Entorno } from '../../Entorno/Entorno';
import { ProductoServicio } from '../../Servicios/producto.service';
import { AlertaServicio } from '../../Servicios/alerta.service';
import { manejarErrorApi } from '../../Utils/error-parser';
import { ObservacionesPedidosModal } from '../compartidos/observaciones-pedidos-modal/observaciones-pedidos-modal';
// xlsx se carga de forma dinamica dentro de exportarExcel() para no incluirlo en el bundle inicial.

type ViewMode = 'normal' | 'ajustar' | 'abastecer';

@Component({
    selector: 'app-materia-prima',
    standalone: true,
    imports: [CommonModule, FormsModule, ObservacionesPedidosModal],
    templateUrl: './materia-prima.html',
    styleUrl: './materia-prima.css'
})
export class MateriaPrima implements OnInit {
    private servicioProducto = inject(ProductoServicio);
    private servicioAlerta = inject(AlertaServicio);
    private router = inject(Router);

    colorSistema = Entorno.ColorSistema;

    // Datos
    insumos = signal<Producto[]>([]);
    categorias = signal<CategoriaProducto[]>([]);
    unidades = signal<UnidadMedida[]>([]);
    cargando = signal(false);

    // Observaciones de los pedidos (se muestran al entrar a abastecer).
    observaciones = signal<PedidoObservacion[]>([]);
    mostrarObservaciones = signal(false);

    // Estado de la Vista
    modo = signal<ViewMode>('normal');

    // Cambios temporales para edición inline
    cambiosAjuste = new Map<number, number>(); // CodigoProducto -> NuevoStock
    cambiosAbastecer = new Map<number, number>(); // CodigoProducto -> CantidadAumentar

    // Busqueda
    textoBusqueda = signal('');
    codigoBarrasBusqueda = signal('');

    // Paginacion
    paginaActual = signal(1);
    itemsPorPagina = 7;

    // Ordenamiento
    columnaOrden = signal<string>('');
    ordenAscendente = signal<boolean>(true);

    // Modales (Obsoleto, ahora navegamos)
    mostrarModal = signal(false);
    insumoSeleccionado = signal<Producto | null>(null);

    insumosFiltrados = computed(() => {
        let filtrados = [...this.insumos()];

        // En modo abastecer, mostrar unicamente productos con cantidad pendiente de abastecer
        if (this.modo() === 'abastecer') {
            filtrados = filtrados.filter(p => (p.CantidadConsumida || 0) > 0);
        }

        // Filtro dinamico por codigo de barras (coincidencia parcial, sin distinguir mayusculas)
        const barra = this.codigoBarrasBusqueda().trim().toLowerCase();
        if (barra) {
            filtrados = filtrados.filter(p => (p.CodigoBarra || '').toLowerCase().includes(barra));
        }

        // Filtro por texto
        const busqueda = this.textoBusqueda().toLowerCase().trim();
        if (busqueda) {
            filtrados = filtrados.filter(p =>
                p.NombreProducto.toLowerCase().includes(busqueda) ||
                p.NombreCategoria?.toLowerCase().includes(busqueda) ||
                p.NombreUnidad?.toLowerCase().includes(busqueda)
            );
        }

        // Ordenamiento
        const columna = this.columnaOrden();
        if (columna) {
            filtrados.sort((a: any, b: any) => {
                let valA = a[columna];
                let valB = b[columna];

                if (typeof valA === 'string') {
                    valA = valA.toLowerCase();
                    valB = (valB || '').toLowerCase();
                }

                if (valA < valB) return this.ordenAscendente() ? -1 : 1;
                if (valA > valB) return this.ordenAscendente() ? 1 : -1;
                return 0;
            });
        }

        return filtrados;
    });

    // Paginacion computada
    totalRegistros = computed(() => this.insumosFiltrados().length);
    totalPaginas = computed(() => Math.ceil(this.totalRegistros() / this.itemsPorPagina));

    // Ventana de páginas (con "...") para que la paginación no se desborde y tape los
    // botones de acción cuando hay muchas páginas.
    paginasVisibles = computed<(number | string)[]>(() => {
        const total = this.totalPaginas();
        const actual = this.paginaActual();
        if (total <= 5) return Array.from({ length: total }, (_, i) => i + 1);
        if (actual <= 3) return [1, 2, 3, 4, '...', total];
        if (actual >= total - 2) return [1, '...', total - 3, total - 2, total - 1, total];
        return [1, '...', actual - 1, actual, actual + 1, '...', total];
    });

    // Marca en rojo cuando el stock llegó al mínimo configurado; si no hay mínimo
    // configurado, marca al quedar en 0 (comportamiento previo).
    stockBajo(p: any): boolean {
        const min = Number(p?.StockMinimo) || 0;
        const stock = Number(p?.Stock) || 0;
        const umbral = min > 0 ? min : 0;
        return stock <= umbral;
    }

    insumosPaginados = computed(() => {
        const inicio = (this.paginaActual() - 1) * this.itemsPorPagina;
        const fin = inicio + this.itemsPorPagina;
        return this.insumosFiltrados().slice(inicio, fin);
    });

    rangoInicio = computed(() => this.totalRegistros() === 0 ? 0 : (this.paginaActual() - 1) * this.itemsPorPagina + 1);
    rangoFin = computed(() => Math.min(this.paginaActual() * this.itemsPorPagina, this.totalRegistros()));

    ngOnInit() {
        this.cargarCatalogos();
        this.cargarInsumos();
    }

    async cargarCatalogos() {
        try {
            const [resCat, resUni] = await Promise.all([
                this.servicioProducto.ListarCategorias('materiaprima', 'INSUMO'),
                this.servicioProducto.ListarUnidades('materiaprima')
            ]);
            if (resCat.success) {
                const listado = Array.isArray(resCat.data) ? resCat.data : (resCat.data?.Listado || []);
                this.categorias.set(listado);
            }
            if (resUni.success) {
                const listado = Array.isArray(resUni.data) ? resUni.data : (resUni.data?.Listado || []);
                this.unidades.set(listado);
            }
        } catch (error) {
            console.error('Error cargando catálogos:', error);
        }
    }

    async cargarInsumos() {
        this.cargando.set(true);
        try {
            const res = await this.servicioProducto.ListarInsumos('materiaprima');
            const listadoRaw = Array.isArray(res.data) ? res.data : (res.data?.Listado || []);
            const insumosMapeados = listadoRaw.map((p: any) => ({
                ...p,
                CodigoProducto: p.CodigoProducto,
                CodigoBarra: p.CodigoBarra ?? p.CodigoBarras ?? p.Codigobarra ?? '',
                NombreProducto: p.Producto || p.NombreProducto,
                NombreCategoria: p.NombreCategoriaProducto || p.NombreCategoria || (p.CategoriaProducto?.NombreCategoriaProducto),
                NombreUnidad: p.NombreUnidad || p.Abreviatura || (p.UnidadMedida?.NombreUnidad),
                Stock: p.StockActual !== undefined ? p.StockActual : (p.Inventario?.StockActual ?? p.Stock),
                StockMinimo: p.StockMinimo !== undefined ? p.StockMinimo : (p.Inventario?.StockMinimo),
                StockSugerido: p.StockSugerido !== undefined ? p.StockSugerido : (p.Inventario?.StockSugerido),
                PrecioCompra: p.PrecioCompra !== undefined ? p.PrecioCompra : (p.Inventario?.PrecioCompra),
                TipoProducto: 'INSUMO',
                Estatus: p.Estatus,
                CantidadConsumida: p.CantidadConsumida || p.Utilizada || p.Utilizado || 0
            }));

            this.insumos.set(insumosMapeados);

            // Observaciones de los pedidos: se muestran al entrar (filtrando el placeholder "Sin observaciones").
            const obs: PedidoObservacion[] = (res.data?.PedidosObservaciones || [])
                .filter((o: PedidoObservacion) => o.Observaciones && o.Observaciones.trim() !== '' && o.Observaciones !== 'Sin observaciones');
            this.observaciones.set(obs);
        } catch (error) {
            this.servicioAlerta.MostrarError({ error: { message: 'Error al cargar insumos' } });
        } finally {
            this.cargando.set(false);
        }
    }

    // Acciones de Vista
    activarAjuste() {
        this.modo.set('ajustar');
        this.cambiosAjuste.clear();
    }

    activarAbastecer() {
        this.modo.set('abastecer');
        this.cambiosAbastecer.clear();
        // Al entrar a abastecer, mostrar las observaciones de los pedidos (si hay).
        if (this.observaciones().length > 0) this.mostrarObservaciones.set(true);
    }

    async regresarNormal(forzar = false) {
        if (
            !forzar &&
            ((this.modo() === 'ajustar' && this.cambiosAjuste.size > 0) ||
            (this.modo() === 'abastecer' && this.cambiosAbastecer.size > 0))
        ) {
            const confirmado = await this.servicioAlerta.Confirmacion(
                'Los cambios no guardados se perderán.',
                '¿Desea salir de todos modos?',
                'Salir',
                'Cancelar'
            );
            if (!confirmado) return;
        }

        this.modo.set('normal');
        this.cambiosAjuste.clear();
        this.cambiosAbastecer.clear();
    }

    // Handlers de cambios inline
    preventNegative(event: KeyboardEvent) {
        if (event.key === '-' || event.key === 'e') {
            event.preventDefault();
        }
    }

    preventNegativePaste(event: ClipboardEvent) {
        const clipboardData = event.clipboardData;
        const pastedText = clipboardData?.getData('text');
        if (pastedText && (pastedText.includes('-') || pastedText.includes('e'))) {
            event.preventDefault();
        }
    }

    onCambioAjuste(codigo: number, target: any) {
        const inputElement = target as HTMLInputElement;
        let num = Number(inputElement.value);
        if (num < 0 || isNaN(num)) {
            num = 0;
            inputElement.value = '0';
        }
        this.cambiosAjuste.set(codigo, num);
    }

    onCambioAbastecer(codigo: number, valor: string) {
        this.cambiosAbastecer.set(codigo, Number(valor));
    }

    async guardarCambios() {
        if (this.modo() === 'ajustar') {
            await this.guardarAjuste();
        } else if (this.modo() === 'abastecer') {
            await this.guardarAbastecer();
        }
    }

    private async guardarAjuste() {
        if (this.cambiosAjuste.size === 0) {
            this.regresarNormal();
            return;
        }

        this.cargando.set(true);
        try {
            const payload = {
                Productos: Array.from(this.cambiosAjuste.entries()).map(([CodigoProducto, StockActual]) => ({
                    CodigoProducto,
                    StockActual: Number(StockActual)
                }))
            };

            // Usar endpoint de actualizar stock (Ajuste manual)
            const res = await this.servicioProducto.ActualizarStockInsumo(payload);
            if (res.success) {
                this.servicioAlerta.MostrarExito('Stock ajustado correctamente');
                await this.cargarInsumos();
                this.cambiosAjuste.clear();
                this.regresarNormal(true);
            } else {
                this.servicioAlerta.MostrarError(manejarErrorApi(res));
            }
        } catch (error) {
            this.servicioAlerta.MostrarError(manejarErrorApi(error));
        } finally {
            this.cargando.set(false);
        }
    }

    private async guardarAbastecer() {
        this.cargando.set(true);
        try {
            // Recolectar todos los insumos que tengan un consumo > 0 (considerando cambios actuales y valores previos)
            const insumosAEnviar = this.insumos()
                .filter(i => {
                    const valorEditado = this.cambiosAbastecer.get(i.CodigoProducto!);
                    const valor = valorEditado !== undefined ? Number(valorEditado) : (i.CantidadConsumida || 0);
                    return valor > 0 && i.CodigoProducto !== undefined;
                })
                .map(i => {
                    return {
                        CodigoProducto: i.CodigoProducto as number
                    };
                });

            if (insumosAEnviar.length === 0) {
                this.servicioAlerta.MostrarAlerta('No hay productos con consumo mayor a cero para procesar.');
                this.cargando.set(false);
                return;
            }

            const payload = { Insumos: insumosAEnviar };

            // Usar endpoint de abastecer (Consumir insumos producción según backend)
            const res = await this.servicioProducto.ConsumirInsumosProduccion(payload);
            if (res.success) {
                this.servicioAlerta.MostrarExito('Materia prima abastecida correctamente');
                await this.cargarInsumos();
                this.cambiosAbastecer.clear();
                this.regresarNormal(true);
            } else {
                this.servicioAlerta.MostrarError(manejarErrorApi(res));
            }
        } catch (error) {
            this.servicioAlerta.MostrarError(manejarErrorApi(error));
        } finally {
            this.cargando.set(false);
        }
    }

    // CRUD Insumos
    crearInsumo() {
        this.router.navigate(['/materia-prima/nuevo']);
    }

    editarInsumo(insumo: Producto) {
        this.router.navigate(['/materia-prima/editar', insumo.CodigoProducto]);
    }

    async eliminarInsumo(id: number | undefined) {
        if (!id) return;
        const confirmado = await this.servicioAlerta.Confirmacion(
            '¿Esta seguro de eliminar esta materia prima?',
            'Esta accion no se puede deshacer'
        );
        if (confirmado) {
            try {
                const res = await this.servicioProducto.Eliminar('materiaprima', id);
                if (res.success) {
                    this.servicioAlerta.MostrarExito(res.message);
                    this.cargarInsumos();
                } else {
                    this.servicioAlerta.MostrarError(manejarErrorApi(res));
                }
            } catch (error) {
                this.servicioAlerta.MostrarError(manejarErrorApi(error));
            }
        }
    }

    // Utils
    ordenar(columna: string) {
        if (this.columnaOrden() === columna) {
            this.ordenAscendente.set(!this.ordenAscendente());
        } else {
            this.columnaOrden.set(columna);
            this.ordenAscendente.set(true);
        }
        this.paginaActual.set(1);
    }

    alCambiarBusqueda(evento: Event) {
        const input = evento.target as HTMLInputElement;
        this.textoBusqueda.set(input.value);
        this.paginaActual.set(1);
    }

    alCambiarBarras(evento: Event) {
        const input = evento.target as HTMLInputElement;
        this.codigoBarrasBusqueda.set(input.value);
        this.paginaActual.set(1);
    }

    irAPagina(p: number) { this.paginaActual.set(p); }
    paginaAnterior() { if (this.paginaActual() > 1) this.paginaActual.update((v: number) => v - 1); }
    paginaSiguiente() { if (this.paginaActual() < this.totalPaginas()) this.paginaActual.update((v: number) => v + 1); }

    async exportarExcel() {
        const XLSX = await import('xlsx');
        const datos = this.insumosFiltrados().map((p: Producto, i: number) => ({
            'No.': i + 1,
            'Categoria': p.NombreCategoria,
            'Producto': p.NombreProducto,
            'Unidad': p.NombreUnidad,
            'Stock': p.Stock,
            'Estatus': p.Estatus === 1 ? 'Activo' : 'Inactivo'
        }));
        const hoja = XLSX.utils.json_to_sheet(datos);
        const libro = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(libro, hoja, 'Materia Prima');
        XLSX.writeFile(libro, `Materia_Prima_${new Date().toISOString().split('T')[0]}.xlsx`);
    }
}
